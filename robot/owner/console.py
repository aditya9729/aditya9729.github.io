#!/usr/bin/env python3
"""Private, loopback-only owner console. Start from a clone of the Pages repository."""
import argparse
import base64
import contextlib
import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import webbrowser
import zipfile
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from intake import LIMIT, already, clean, matching, possible_match, pdf_meta, prepare, resolve, write, check_resources
from lesson import GUIDE, note_html, render, validate

ROOT=Path(__file__).resolve().parents[1]
PRIVATE=Path(os.getenv('ROBOT_IMPORT_DIR',str(Path.home()/'.local/share/robot-notebook/imports'))).resolve()
LOCK=threading.RLock()
ACTIVE=set()
TOKEN=secrets.token_urlsafe(32)
SESSION=secrets.token_urlsafe(32)
BASE='https://aditya9729.github.io/robot/'
PORT=8764
OUTBOX=None

def state(j): return json.loads((j/'state.json').read_text())
def setstate(j,**kw):
    with LOCK:
        value=state(j) if (j/'state.json').exists() else {}
        value.update(kw)
        tmp=j/'state.tmp'
        write(tmp,value); tmp.replace(j/'state.json')
        return value
def job(id_):
    if not re.fullmatch('[a-f0-9]{24}',id_ or '') or not (PRIVATE/id_/'state.json').exists(): raise ValueError('Unknown import. Start a new one.')
    return PRIVATE/id_
def spawn(j, step, fn):
    with LOCK:
        if j in ACTIVE: return state(j)
        ACTIVE.add(j)
        setstate(j,status=step,error='')
    def work():
        try: fn()
        except Exception as e: setstate(j,status='error',error=str(e),failed=step)
        finally:
            with LOCK: ACTIVE.discard(j)
    threading.Thread(target=work,daemon=True).start()
    return state(j)
def reviewed_location(record,m):
    slug=record['slug']
    rel='papers/'+slug+'/'
    for old in record.get('versions',[]):
        if isinstance(old,dict) and already(old,m) and old.get('version')!=record.get('version'):
            archive=rel+'versions/'+slugify(old['version'])+'/'
            if (ROOT/archive/'index.html').is_file(): return archive
    return rel

def resolve_one(j,source='',binary=None):
    if binary is not None: m=pdf_meta(j,binary)
    else: m=resolve(j,source)
    if 'choices' in m: setstate(j,status='choose',**m); return
    r=matching(ROOT,m)
    potential=possible_match(ROOT,m) if not r else None
    setstate(j,status='confirm',metadata=m,possible=potential['slug'] if potential else '',existing=({'slug':r['slug'],'version':r.get('version'),'duplicate':already(r,m),'url':BASE+reviewed_location(r,m)} if r else None))
def packet(j):
    if (j/'packet.zip').exists(): (j/'packet.zip').unlink()
    with zipfile.ZipFile(j/'packet.zip','w',zipfile.ZIP_DEFLATED) as z:
        for f in sorted(j.iterdir()):
            if f.name in ('source.txt','figures.json','assignment.txt','metadata.json','earlier.json','earlier-lesson.html','earlier-source.txt','resources.json','source.pdf') or re.fullmatch(r'pages-\d+\.jpg',f.name): z.write(f, f.name)

def stage(j,m):
    prepare(j,m)
    old=matching(ROOT,m)
    if old:
        write(j/'earlier.json',old)
        former=ROOT/'papers'/old['slug']/'index.html'
        if former.is_file(): shutil.copyfile(former,j/'earlier-lesson.html')
        for prev in PRIVATE.glob('*/metadata.json'):
            earlier=json.loads(prev.read_text())
            if earlier.get('arxiv')==m.get('arxiv') and earlier.get('title')==m.get('title') and earlier.get('version')==old.get('version') and (prev.parent/'source.txt').exists():
                shutil.copyfile(prev.parent/'source.txt',j/'earlier-source.txt'); break
    write(j/'resources.json',check_resources(j/'source.pdf'))
    write(j/'metadata.json',m)
    (j/'assignment.txt').write_text(GUIDE)
    packet(j)
    setstate(j,status='ready',metadata=m,message='Full text and figure sheets are ready for review.')
def resource_list(j,reviewed=False):
    filename='reviewed-resources.json' if reviewed and (j/'reviewed-resources.json').exists() else 'resources.json'
    path=j/filename
    return json.loads(path.read_text()) if path.is_file() else []

def draft(j,data):
    m=state(j)['metadata']
    import fitz
    with fitz.open(j/'source.pdf') as doc: validate(data,len(doc),m.get('source'))
    if matching(ROOT,m) and not clean(data.get('changed')): raise ValueError('Describe exactly what changed in this revision.')
    # Preserve every reviewed link. For repository URLs, recheck a concrete public file.
    known={r['url']:r for r in resource_list(j)}
    manual=data.get('resources',[])
    if not isinstance(manual,list) or len(manual)>16: raise ValueError('Include up to 16 official resource links.')
    from intake import http_url
    for item in manual:
        if not isinstance(item,dict) or not item.get('label'): raise ValueError('Each resource needs a label and public URL.')
        url=http_url(item['url'])
        if url not in known:
            found=check_resources(links=[url])
            info=next(iter(found),None)
            detail=info['label']+' · '+info['status'] if info else 'owner-linked resource; release files unverified'
            if not info and item.get('kind') in ('venue','project','paper'):
                from intake import fetch
                try:
                    content,_,_=fetch(url)
                    detail='public primary page verified' if content else 'public page content unverified'
                except ValueError: detail='public page unavailable during verification'
            known[url]={'url':url,'label':clean(item['label']),'status':detail}
    write(j/'reviewed-resources.json',list(known.values()))
    write(j/'draft.json',data)
    old=matching(ROOT,m)
    display_history=list(old.get('versions',[])) if old else []
    if old and old.get('version')!=m.get('version'):
        display_history.append({'version':old['version'],'url':BASE+'papers/'+old['slug']+'/','changed':old.get('changed','Earlier lesson')})
    m['slug']=lesson_slug(m,old)
    (j/'preview.html').write_text(render(m,data,display_history,resources=list(known.values())))
    setstate(j,status='review',metadata=m,error='',message='Review the lesson, evidence and release links before publishing.')
def generate(j):
    binary=shutil.which('codex')
    if not binary: raise ValueError('Codex CLI is unavailable. Download the private evidence packet and import reviewed lesson JSON.')
    proc=subprocess.run([binary,'exec','--ephemeral','--skip-git-repo-check','--sandbox','read-only','-C',str(j),'-o',str(j/'reply.txt'),'-'],input=GUIDE+'\nRead the files in the current directory, including numbered contact sheets or source.pdf. Return JSON only.',text=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=1200)
    if proc.returncode or not (j/'reply.txt').exists(): raise ValueError('Codex could not generate a lesson. Check codex login on the owner machine, or use the evidence packet and import reviewed JSON.')
    answer=(j/'reply.txt').read_text().strip()
    answer=re.sub(r'^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$','',answer)
    draft(j,json.loads(answer))
def slugify(s): return re.sub('[^a-z0-9]+','-',s.lower()).strip('-')[:68].rstrip('-') or 'paper'
def lesson_slug(m,old=None):
    """Keep confirmed revisions at their URL and never claim an occupied new URL."""
    if old:
        slug=old['slug']
    else:
        title=m['title'].split(':',1)[0] if ':' in m['title'] and len(m['title'].split(':',1)[0])>=10 else m['title']
        # Choose an identity before slugification: slugify('') intentionally returns
        # 'paper', so using it in an `or` chain would discard the PDF fingerprint.
        identity=m.get('arxiv')
        if not identity:
            digest=m.get('sha256') or (hashlib.sha256(m['source'].encode()).hexdigest() if m.get('source') else '')
            if not re.fullmatch(r'[a-fA-F0-9]{64}',digest):
                raise ValueError('This import has no stable source identity. Resolve the primary link or process the full PDF again before publishing.')
            identity=digest[:12]
        slug=slugify(title)+'-'+slugify(identity)
    if not re.fullmatch(r'[a-z0-9]+(?:-[a-z0-9]+)*',slug):
        raise ValueError('The selected title generated an invalid lesson identifier. Check the confirmed title before retrying.')
    folder=ROOT/'papers'/slug
    record=ROOT/'records'/f'{slug}.json'
    if folder.is_symlink() or record.is_symlink():
        raise ValueError('The lesson address points to a filesystem link. Restore its normal files before retrying; no lesson was replaced.')
    if not old and (folder.exists() or record.exists()):
        raise ValueError('This lesson address is already occupied by another entry. No lesson was replaced. Start a new import with a distinctive title, or explicitly confirm the existing paper as a revision.')
    return slug
def publish(j,push=True):
    s=state(j); m=s['metadata']; doc=json.loads((j/'draft.json').read_text()) if m['kind']=='paper' else None
    with LOCK:
        old=matching(ROOT,m)
        slug=lesson_slug(m,old)
        m['slug']=slug
        folder=ROOT/'papers'/slug
        rec=ROOT/'records'/f'{slug}.json'
        link=BASE+'papers/'+slug+'/'
        if already(old,m) and not s.get('pending_push'):
            # An existing local record can also be a reviewed but unpushed change.
            rel=reviewed_location(old,m); link=BASE+rel
            expected=hashlib.sha256((ROOT/rel/'index.html').read_bytes()).hexdigest()
            setstate(j,status='awaiting',slug=slug,public_hash=expected,url=link,message='This version is already in the local checkout. Check its live publication before considering it published.')
            check_live(j); return
        if old and re.fullmatch(r'v\d+',m['version']) and re.fullmatch(r'v\d+',old['version']) and int(m['version'][1:]) < int(old['version'][1:]) and not already(old,m):
            raise ValueError('The current lesson covers a newer version. Import the latest paper, or open the current lesson.')
        if not s.get('pending_push'):
            if not re.fullmatch(r'[a-zA-Z0-9_-]{1,80}',m['version']): raise ValueError('Unsupported revision identifier.')
            folder.mkdir(parents=True,exist_ok=True); rec.parent.mkdir(parents=True,exist_ok=True)
            history=list(old.get('versions',[])) if old else []
            if old and (folder/'index.html').exists():
                previous=folder/'versions'/slugify(old['version'])
                if not previous.exists():
                    previous.mkdir(parents=True)
                    for f in folder.iterdir():
                        if f.name=='versions': continue
                        if f.is_dir(): shutil.copytree(f,previous/f.name)
                        else: shutil.copy2(f,previous/f.name)
                history.append({'version':old['version'],'sha256':old.get('sha256',''),'changed':old.get('changed','Earlier reviewed lesson'),'url':link+'versions/'+slugify(old['version'])+'/'})
            record={k:m.get(k) for k in ('slug','title','authors','arxiv','published','revised','version','source','sha256')}
            record.update(slug=slug,topics=doc['topics'] if doc else ['Research note'],embodiments=doc['embodiments'] if doc else [],summary=doc['summary'] if doc else m['summary'],versions=history,kind=m['kind'],changed=(doc['changed'] if doc and old else 'First reviewed version' if doc else 'Owner note'))
            page=render(m,doc,history,resources=resource_list(j,True)) if doc else note_html(m)
            (folder/'index.html').write_text(page)
            write(rec,record)
            setstate(j,pending_push=True,metadata=m)
        cmd=[sys.executable, str(ROOT/'publish.py'),'library',slug]
        if OUTBOX: cmd+=['--bundle',str(OUTBOX/(j.name+'.json'))]
        elif push: cmd+=['--push']
        run=subprocess.run(cmd,cwd=ROOT.parent,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,timeout=180)
        if run.returncode: raise ValueError('Publish did not finish. Your reviewed draft is saved. Check Git credentials, pull current main, then retry. '+run.stdout[-650:])
        if OUTBOX:
            setstate(j,status='awaiting',pending_push=False,url=link,slug=slug,public_hash=hashlib.sha256((folder/'index.html').read_bytes()).hexdigest(),message='Public files are ready in the private connector outbox. Have the authenticated publisher apply the bundle, then check the live page.')
        else:
            setstate(j,status='awaiting',pending_push=False,url=link,slug=slug,public_hash=hashlib.sha256((folder/'index.html').read_bytes()).hexdigest(),message='Git push succeeded. Check live publication after GitHub Pages builds.')

def check_live(j):
    from intake import fetch
    s=state(j)
    try:
        data,_,_=fetch(s['url']+'?v='+s['public_hash'][:12])
        if hmac.compare_digest(hashlib.sha256(data).hexdigest(),s['public_hash']):
            return setstate(j,status='done',message='The permanent live URL serves the reviewed lesson.')
    except ValueError: pass
    return setstate(j,status='awaiting',message='The matching page has not deployed yet. Publish the reviewed changes if needed, then retry after the GitHub Pages build.')

class Handler(BaseHTTPRequestHandler):
    server_version='NotebookOwner'
    def log_message(self,fmt,*args): pass
    def send(self,data,kind='application/json',status=200,headers=()):
        if not isinstance(data,bytes): data=json.dumps(data).encode()
        self.send_response(status)
        self.send_header('Content-Type',kind); self.send_header('Content-Length',str(len(data)))
        self.send_header('Cache-Control','no-store'); self.send_header('X-Content-Type-Options','nosniff')
        self.send_header('Referrer-Policy','no-referrer')
        self.send_header('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'")
        for k,v in headers: self.send_header(k,v)
        self.end_headers(); self.wfile.write(data)
    def local(self): return self.headers.get('Host')==f'127.0.0.1:{PORT}'
    def logged(self): return any(hmac.compare_digest(x.strip(), 'robot_owner='+SESSION) for x in self.headers.get('Cookie','').split(';'))
    def do_GET(self):
        if not self.local(): return self.send({'error':'Open the console on 127.0.0.1.'},status=403)
        p=urlsplit(self.path).path
        if p in ['/','/console.js','/form.css']:
            f={'/':'console.html','/console.js':'console.js','/form.css':'form.css'}[p]
            return self.send((Path(__file__).parent/f).read_bytes(),{'/':'text/html; charset=utf-8','/console.js':'text/javascript','/form.css':'text/css'}[p])
        if not self.logged(): return self.send({'error':'Sign in using the private launch link printed by console.py.'},status=401)
        try:
            if p=='/api/session': return self.send({'ok':True})
            if p in ('/robot/assets/site.css','/robot/assets/notebook.css','/robot/assets/reader.js','/robot/assets/mark.svg','/robot/owner/reading.css','/robot/owner/result.js'):
                kind={'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}[Path(p).suffix]
                return self.send((ROOT/p.removeprefix('/robot/')).read_bytes(),kind)
            bits=p.strip('/').split('/')
            if len(bits)!=3 or bits[0]!='api': raise ValueError('Unknown route.')
            j=job(bits[1])
            if bits[2]=='state':
                s=state(j); busy={'resolving','extracting','generating','publishing'}
                with LOCK:
                    if s['status'] in busy and j not in ACTIVE:
                        s=setstate(j,status='error',failed=s['status'],error='The owner desk restarted. Retry this step or resubmit the source.')
                return self.send(s)
            if bits[2]=='preview': return self.send((j/'preview.html').read_bytes(),'text/html; charset=utf-8')
            if bits[2]=='packet': return self.send((j/'packet.zip').read_bytes(),'application/zip',headers=[('Content-Disposition','attachment; filename="private-research-packet.zip"')])
            raise ValueError('Unknown resource.')
        except (ValueError,OSError) as e: return self.send({'error':str(e)},status=400)
    def do_POST(self):
        origin=f'http://127.0.0.1:{PORT}'
        if not self.local() or self.headers.get('Origin')!=origin or self.headers.get('Content-Type','').split(';')[0]!='application/json': return self.send({'error':'Use the owner console.'},status=403)
        try:
            n=int(self.headers.get('Content-Length','0'))
            if n>LIMIT*1.38+10000: raise ValueError('Input exceeds 60 MiB.')
            d=json.loads(self.rfile.read(n))
            if self.path=='/login':
                if not hmac.compare_digest(str(d.get('token','')),TOKEN): return self.send({'error':'Use the private launch link printed in your terminal.'},status=401)
                return self.send({'ok':True},headers=[('Set-Cookie',f'robot_owner={SESSION}; HttpOnly; SameSite=Strict; Path=/')])
            if not self.logged(): return self.send({'error':'The owner has not signed in.'},status=401)
            if self.path=='/api/start':
                j=PRIVATE/secrets.token_hex(12); j.mkdir(mode=0o700)
                setstate(j,id=j.name,status='new')
                data=base64.b64decode(d['file'],validate=True) if 'file' in d else None
                return self.send(spawn(j,'resolving',lambda:resolve_one(j,clean(d.get('source')),data)))
            j=job(d.get('job')); s=state(j); op=self.path
            with LOCK:
                if j in ACTIVE: return self.send(state(j))
            if op=='/api/choose' and s['status'] in ('choose','error'):
                source=clean(d.get('source')); return self.send(spawn(j,'resolving',lambda:resolve_one(j,source)))
            if op=='/api/confirm' and s['status'] in ('confirm','error'):
                m=s.get('metadata') or {}
                if s.get('possible') and d.get('related') is True: m['confirmed_related_slug']=s['possible']
                if d.get('title'): m['title']=clean(d['title'])[:500]
                if d.get('authors'): m['authors']=[clean(x) for x in d['authors'] if clean(x)]
                if not m.get('title') or not m.get('authors'): raise ValueError('Confirm the title and authors first.')
                if m['kind']=='note':
                    m['summary']=clean(d.get('note'))
                    if not m['summary']: raise ValueError('Write a short public research note in your own words.')
                    m['title']=clean(d.get('title'))
                    m['slug']=lesson_slug(m,matching(ROOT,m))
                    (j/'preview.html').write_text(note_html(m)); return self.send(setstate(j,status='review',metadata=m))
                return self.send(spawn(j,'extracting',lambda:stage(j,m)))
            if op=='/api/generate' and (j/'packet.zip').exists(): return self.send(spawn(j,'generating',lambda:generate(j)))
            if op=='/api/draft' and (j/'packet.zip').exists(): draft(j,d['draft']); return self.send(state(j))
            if op=='/api/check' and s['status']=='awaiting': return self.send(check_live(j))
            if op=='/api/publish' and ((j/'preview.html').exists() or s.get('pending_push')) and d.get('confirmed') is True:
                return self.send(spawn(j,'publishing',lambda:publish(j)))
            raise ValueError('This step is unavailable. Reopen the current import or start over.')
        except Exception as exc: return self.send({'error':str(exc)},status=400)

def main():
    global PORT,OUTBOX
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('--port',type=int,default=8764); p.add_argument('--no-browser',action='store_true')
    p.add_argument('--connector-outbox',type=Path,help='Write a reviewed public publication bundle for an authenticated connector instead of using git push.')
    a=p.parse_args(); PORT=a.port
    if a.connector_outbox:
        OUTBOX=a.connector_outbox.resolve()
        if OUTBOX==ROOT.parent or ROOT.parent in OUTBOX.parents: sys.exit('Keep the connector outbox outside the public repository.')
        OUTBOX.mkdir(parents=True,exist_ok=True,mode=0o700)
    os.umask(0o077)
    if PRIVATE==ROOT.parent or ROOT.parent in PRIVATE.parents: sys.exit('Place ROBOT_IMPORT_DIR outside the public repository.')
    PRIVATE.mkdir(mode=0o700,parents=True,exist_ok=True)
    server=ThreadingHTTPServer(('127.0.0.1',PORT),Handler)
    url=f'http://127.0.0.1:{PORT}/#login='+TOKEN
    print('Private owner login (same computer/browser): '+url,flush=True)
    print('Private originals and evidence packets: '+str(PRIVATE),flush=True)
    if not a.no_browser: webbrowser.open(url)
    server.serve_forever()
if __name__=='__main__': main()
