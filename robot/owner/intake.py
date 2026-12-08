"""Resolve owner submissions. All raw source material stays in the private job folder."""
import hashlib
import ipaddress
import json
import re
import socket
from functools import lru_cache
from collections import defaultdict
from datetime import datetime
from email.utils import parsedate_to_datetime
from html import unescape
from html.parser import HTMLParser
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener, getproxies

import fitz

LIMIT = 60 * 1024 * 1024
ARXIV = r'(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?/\d{7})(?:v\d+)?'
DIRECT = re.compile(r'(?i)(?:https?://(?:www\.|export\.)?arxiv\.org/(?:abs|pdf|html)/|arxiv:\s*)(' + ARXIV + ')')
SOCIAL = {'x.com','twitter.com','mobile.twitter.com','www.twitter.com','www.x.com'}
USER_AGENT = 'RoboticsResearchNotebook/1.0 (owner-requested research)'
def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')

def clean(s):
    return ' '.join(str(s or '').split())

@lru_cache(maxsize=128)
def proxy_dns(host):
    results=[]
    for kind in ('A','AAAA'):
        try:
            url='https://dns.google/resolve?'+urlencode({'name':host,'type':kind})
            with build_opener().open(url,timeout=8) as r: response=json.load(r)
            results.extend(x['data'] for x in response.get('Answer',[]) if x['type'] in (1,28))
        except (OSError,ValueError): continue
    return bool(results) and all(ipaddress.ip_address(x).is_global for x in results)

def http_url(url):
    u = urlsplit(url)
    if u.scheme not in ('http', 'https') or not u.hostname or u.username or u.password or u.port not in (None, 80, 443):
        raise ValueError('Use a public HTTP(S) primary link or upload a local PDF.')
    try:
        ips = socket.getaddrinfo(u.hostname, u.port or 443, type=socket.SOCK_STREAM)
    except OSError as exc:
        # Some owner environments delegate all DNS to their configured egress proxy.
        public_suffixes=('arxiv.org','github.com','github.io','x.com','twitter.com','t.co','huggingface.co','openreview.net')
        if getproxies().get(u.scheme) and (any(u.hostname==d or u.hostname.endswith('.'+d) for d in public_suffixes) or proxy_dns(u.hostname)):
            return url
        raise ValueError(f'Cannot resolve {u.hostname}. Paste a primary link or upload the PDF.') from exc
    if not ips or any(not ipaddress.ip_address(item[4][0]).is_global for item in ips):
        raise ValueError('Source must have a publicly routable address.')
    return url

class Redirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, http_url(newurl))

def fetch(url):
    req = Request(http_url(url), headers={'User-Agent':USER_AGENT})
    try:
        with build_opener(Redirect()).open(req, timeout=22) as r:
            data = r.read(LIMIT + 1)
            if len(data) > LIMIT:
                raise ValueError('Source exceeds the 60 MiB import limit. Supply a smaller full-text PDF.')
            return data, r.geturl(), r.headers.get_content_type()
    except (OSError, HTTPError) as exc:
        raise ValueError(f'{urlsplit(url).hostname} could not return the source ({exc}). Paste a primary link or upload the PDF.') from exc

class Markup(HTMLParser):
    def __init__(self, raw):
        super().__init__()
        self.meta = defaultdict(list)
        self.anchors = []
        self.parts = []
        self.hidden = 0
        self.anchor = None
        self.feed(raw)
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ('script','style'): self.hidden += 1
        if tag=='meta':
            key = a.get('name') or a.get('property') or ''
            self.meta[key.lower()].append(unescape(a.get('content','')))
        if tag=='a' and a.get('href'):
            self.anchor = [a['href'], '']
            self.anchors.append(self.anchor)
    def handle_endtag(self, tag):
        if tag in ('script','style'): self.hidden=max(self.hidden-1,0)
        if tag=='a': self.anchor=None
    def handle_data(self, data):
        if not self.hidden:
            self.parts.append(data)
            if self.anchor is not None: self.anchor[1] += data

def arxiv_id(s):
    s=s.strip().removesuffix('.pdf').rstrip('/')
    if re.fullmatch(ARXIV,s,re.I): return s
    if urlsplit(s).hostname in {'arxiv.org','www.arxiv.org','export.arxiv.org'} or s.lower().startswith('arxiv:'):
        m=DIRECT.match(s)
        if m: return m[1]
    return ''

def arxiv(j, ident):
    base=re.sub(r'v\d+$','',ident)
    data,_,_=fetch(f'https://arxiv.org/abs/{ident}')
    raw=data.decode(errors='replace')
    m=Markup(raw)
    title=m.meta['citation_title']; authors=m.meta['citation_author']
    if not title or not authors: raise ValueError('arXiv metadata is unavailable. Upload the PDF.')
    history={}
    for n,d in re.findall(r'\[v(\d+)\](?:</?[^>]+>|\s)*([A-Za-z]{3},[^<]*?UTC)',raw):
        try: history['v'+n]=parsedate_to_datetime(clean(d)).date().isoformat()
        except ValueError: pass
    version=(ident[len(base):] or max(history,key=lambda k:int(k[1:]), default=''))
    if not version: raise ValueError('arXiv did not identify a dated version. Try a versioned arXiv link.')
    published=(history.get('v1') or clean(m.meta['citation_date'][0]).replace('/','-'))
    return {'arxiv':base,'title':clean(title[0]),'authors':authors,'version':version,'published':published,
            'revised':history.get(version) if version!='v1' else None,'source':f'https://arxiv.org/abs/{base}{version}',
            'pdf':f'https://arxiv.org/pdf/{base}{version}','kind':'paper'}

def pdf_meta(j, data, url=''):
    if len(data)>LIMIT: raise ValueError('PDF exceeds 60 MiB.')
    try:
        with fitz.open(stream=data, filetype='pdf') as doc:
            if doc.needs_pass or not len(doc): raise ValueError('PDF is encrypted or empty.')
            md=doc.metadata or {}
            first=doc[0].get_text()
            if len(first.strip())<75: raise ValueError('No extractable text on the first page. Upload a searchable/OCR PDF or paste its primary link.')
    except Exception as e: raise ValueError(f'Cannot parse PDF. {e}') from e
    (j/'source.pdf').write_bytes(data)
    digest=hashlib.sha256(data).hexdigest()
    # arXiv stamps can follow a column of extracted text; use the first page only.
    match=re.search(r'(?im)^\s*arxiv:\s*('+ARXIV+r')(?=\s|\[|$)',first)
    if match:
        try: result=arxiv(j,match[1])
        except ValueError: result=None
        if result:
            result['sha256']=digest
            return result
    title=clean(md.get('title')) or next((clean(x) for x in first.splitlines() if len(clean(x))>15),'')
    authors=[clean(a) for a in re.split(r'\s*;\s*|\s+and\s+',str(md.get('author') or '')) if clean(a)]
    return {'title':title,'authors':authors,'source':url,'version':'file-'+digest[:10], 'sha256':digest,
            'published':None,'revised':None,'arxiv':'','pdf':url,'kind':'paper'}

def normalize_links(raw, base):
    m=Markup(raw)
    ids=[]; docs=[]; projects=[]
    for val in m.meta.get('citation_pdf_url',[]): docs.append(urljoin(base,val))
    for href, label in m.anchors:
        if href.startswith('#') or label.strip().lower().startswith('pic.twitter.com/'): continue
        u=urljoin(base, href); p=urlsplit(u)
        if p.scheme not in ('http','https'): continue
        if arxiv_id(u): ids.append('https://arxiv.org/abs/'+arxiv_id(u))
        elif p.path.lower().endswith('.pdf'): docs.append(u)
        elif p.hostname=='t.co' or (p.hostname not in SOCIAL and (re.search(r'(?i)paper|project|publication|code|github',label) or (p.hostname==urlsplit(base).hostname and len(clean(label))>55))):
            projects.append(u)
    for ident in DIRECT.findall(clean(' '.join(m.parts))):
        ids.append('https://arxiv.org/abs/'+ident)
    return list(dict.fromkeys(ids or docs or projects))[:30], m

def xsource(j, url):
    found=re.search(r'/status(?:es)?/(\d+)',urlsplit(url).path)
    if not found: raise ValueError('Use the public URL of a specific X post in the thread.')
    oid=found[1]
    thread,coverage=inspect_thread(url)
    if thread: return {'choices':thread,'message':coverage+' Choose a primary source.'}
    try:
        data,_,_=fetch('https://publish.twitter.com/oembed?'+urlencode({'url':url,'omit_script':'true'}))
        o=json.loads(data)
        raw=o['html']
    except Exception as exc:
        raise ValueError('X did not expose the post text and cited URLs. Paste the cited primary link or upload its PDF. No lesson was created.') from exc
    links,m=normalize_links(raw,url)
    text=clean(' '.join(m.parts))
    if not text: raise ValueError('No post text was accessible. Paste the primary source or a searchable PDF.')
    if links:
        return {'choices':links,'message':coverage+' Choose a cited primary source.'}
    return {'offer_note':True,'source':url,'title':'Research note · '+text[:72],'excerpt':text[:10000],
            'authors':[o.get('author_name') or 'Author unavailable'],'version':'post-'+oid,'kind':'note'}

def resolve(j, source):
    ident=arxiv_id(source)
    if ident: return arxiv(j,ident)
    url=http_url(source)
    if urlsplit(url).hostname in SOCIAL: return xsource(j,url)
    data,final,kind=fetch(url)
    if arxiv_id(final): return arxiv(j,arxiv_id(final))
    host=urlsplit(final).hostname
    repo_path=urlsplit(final).path.strip('/')
    if host=='github.com' and re.fullmatch(r'[\w.-]+/[\w.-]+',repo_path):
        import base64
        try:
            raw,_,_=fetch('https://api.github.com/repos/'+repo_path+'/readme')
            text=base64.b64decode(json.loads(raw)['content']).decode(errors='replace')
            ids=list(dict.fromkeys('https://arxiv.org/abs/'+x for x in DIRECT.findall(text)))
            pdfs=re.findall(r'https?://[^\s)>]+?\.pdf(?=[\s)>]|$)',text,re.I)
            if ids or pdfs: return {'choices':ids or pdfs,'message':'Choose a paper linked from the repository README.'}
        except (ValueError,KeyError): pass
    if data.startswith(b'%PDF-') or kind=='application/pdf': return pdf_meta(j,data,final)
    if kind not in ('text/html','application/xhtml+xml'): raise ValueError('This source did not return a paper or a project page. Upload the full-text PDF.')
    links,m=normalize_links(data.decode(errors='replace'),final)
    links=[u for u in links if u.rstrip('/')!=final.rstrip('/')]
    if links: return {'choices':links,'message':'Choose a cited paper or primary project.'}
    if urlsplit(final).hostname in SOCIAL:
        return xsource(j,final)
    raise ValueError('This page exposed no full-text PDF or identifiable paper link. Paste a primary link or upload its PDF.')

def prepare(j, meta):
    import PIL.Image, PIL.ImageDraw
    if meta['kind']=='note':
        (j/'source.txt').write_text(meta['excerpt'])
        return
    if not (j/'source.pdf').exists():
        d,_,_=fetch(meta['pdf'])
        if not d.startswith(b'%PDF'): raise ValueError('Full-text download was not a PDF. Upload a searchable PDF.')
        (j/'source.pdf').write_bytes(d)
    with fitz.open(j/'source.pdf') as doc:
        if doc.needs_pass: raise ValueError('Encrypted PDF. Supply an unlocked copy.')
        if len(doc)>250: raise ValueError('More than 250 pages. Supply the individual paper.')
        chunks=[]; figures=[]; sheet=None; draw=None
        for i,page in enumerate(doc):
            page_no=i+1
            text=page.get_text(sort=True)
            chunks.append(f'\n=== PDF PAGE {page_no} ===\n{text}')
            caps=[clean(m)[:260] for m in re.findall(r'(?im)^\s*((?:fig(?:ure)?\.?|table)\s+[A-Z\d]+[.:][^\n]*)',text)]
            if caps: figures.append({'page':page_no,'captions':caps})
            # Render vector figures as well as embedded rasters; every page is represented.
            if i%8==0:
                sheet=PIL.Image.new('RGB',(960,4*341),'white')
                draw=PIL.ImageDraw.Draw(sheet)
            pix=page.get_pixmap(matrix=fitz.Matrix(0.72,0.72),alpha=False)
            im=PIL.Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
            im.thumbnail((468,318))
            x=(i%2)*480; y=((i%8)//2)*341
            sheet.paste(im,(x,y+20)); draw.text((x+4,y+2),f'PDF page {page_no}',fill='black')
            if i%8==7 or page_no==len(doc): sheet.save(j/f'pages-{(i//8)+1:03d}.jpg',quality=84)
        if len(doc)<2 or sum(len(t.strip())>250 for t in chunks)<2 or sum(map(len,chunks))<3200:
            raise ValueError('Too little full text to support a lesson. Supply the complete searchable PDF, not an abstract or scan.')
        (j/'source.txt').write_text('\n'.join(chunks))
        write(j/'figures.json',figures)
    meta['sha256']=hashlib.sha256((j/'source.pdf').read_bytes()).hexdigest()

def records(root):
    return [json.loads(p.read_text()) for p in (root/'records').glob('*.json')]

def matching(root,m):
    for r in records(root):
        if m.get('arxiv') and r.get('arxiv') and m['arxiv']!=r['arxiv']: continue
        if m.get('arxiv') and m['arxiv']==r.get('arxiv'): return r
        if m.get('sha256') and any(x.get('sha256')==m['sha256'] for x in [r]+r.get('versions',[]) if isinstance(x,dict)): return r
        if m.get('source') and m['source']==r.get('source'): return r
        if m.get('confirmed_related_slug') and m['confirmed_related_slug']==r['slug']: return r
    return None

def possible_match(root,m):
    def normalized(x): return re.sub(r'[^\w]','',x.casefold())
    title=normalized(m['title'])
    def names(values):
        return {normalized(part) for a in values for part in re.split(r'[\s,;]+',a) if len(part)>3}
    if len(title)<12: return None
    for r in records(root):
        if m.get('arxiv') and r.get('arxiv') and m['arxiv']!=r['arxiv']: continue
        if normalized(r['title'])==title and names(m.get('authors',[])) & names(r.get('authors',[])): return r
    return None

def already(r,m):
    if not r: return False
    return any((m.get('version') and x.get('version')==m['version']) or (m.get('sha256') and x.get('sha256')==m['sha256'])
               for x in [r]+r.get('versions',[]) if isinstance(x,dict))

def inspect_thread(url):
    """Use X's official API when the owner configured conversation-search access."""
    import os
    token=os.environ.get('X_BEARER_TOKEN')
    if not token: return [],'Public embed covers this post. Paste any additional thread-post URLs to include their citations.'
    oid=re.search(r'/status(?:es)?/(\d+)',urlsplit(url).path)[1]
    def api(path,params):
        req=Request('https://api.x.com/2/'+path+'?'+urlencode(params),headers={'Authorization':'Bearer '+token,'User-Agent':USER_AGENT})
        with build_opener().open(req,timeout=15) as resp: return json.load(resp)
    try:
        fields={'tweet.fields':'conversation_id,author_id,entities'}
        first=api('tweets/'+oid,fields)['data']
        posts=[first]
        params={**fields,'query':'conversation_id:'+first['conversation_id'],'max_results':'100'}
        for _ in range(10):
            result=api('tweets/search/all',params)
            posts.extend(p for p in result.get('data',[]) if p.get('author_id')==first.get('author_id'))
            cursor=result.get('meta',{}).get('next_token')
            if not cursor: break
            params['next_token']=cursor
        urls=[x.get('unwound_url') or x.get('expanded_url') for p in posts for x in p.get('entities',{}).get('urls',[])]
        return list(dict.fromkeys(u for u in urls if u and urlsplit(u).hostname not in SOCIAL)),f'Inspected {len(posts)} accessible posts by the thread author.'
    except Exception:
        return [],'X conversation search is unavailable for this token. Paste additional thread-post URLs to include their citations.'

def check_resources(pdf_path=None, links=()):
    """Report concrete files in officially linked repositories. Limit work per import."""
    import concurrent.futures
    if pdf_path:
        with fitz.open(pdf_path) as doc:
            links=[l.get('uri','') for page in list(doc)[:6] for l in page.get_links()]
    repos={}
    for url in links:
        loc=urlsplit(url); parts=loc.path.strip('/').split('/')
        if loc.hostname=='github.com' and len(parts)>=2:
            name='/'.join(parts[:2]).removesuffix('.git')
            if re.fullmatch(r'[\w.-]+/[\w.-]+',name): repos['https://github.com/'+name]=('github',name)
        if loc.hostname=='huggingface.co' and len(parts)>=2:
            dataset=parts[0]=='datasets'
            name='/'.join(parts[1:3] if dataset else parts[:2])
            if re.fullmatch(r'[\w.-]+/[\w.-]+',name): repos['https://huggingface.co/'+('datasets/' if dataset else '')+name]=('dataset' if dataset else 'model',name)
    def inspect(item):
        url,(kind,name)=item
        try:
            if kind=='github':
                raw,_,_=fetch('https://api.github.com/repos/'+name)
                repo=json.loads(raw); branch=repo['default_branch']
                raw,_,_=fetch('https://api.github.com/repos/'+name+'/git/trees/'+branch+'?recursive=1')
                files=[f['path'] for f in json.loads(raw).get('tree',[]) if f['type']=='blob']
                samples=[f for f in files if re.search(r'\.(py|cpp|cu|rs|jl)$',f) and not re.search(r'(?i)node_modules|site-packages|conf\.py$',f)]
                label='Code tree'
            else:
                raw,_,_=fetch('https://huggingface.co/api/'+('datasets' if kind=='dataset' else 'models')+'/'+name)
                model=json.loads(raw)
                samples=[f['rfilename'] for f in model.get('siblings',[]) if re.search(r'\.(safetensors|pth|ckpt|bin|parquet|arrow|hdf5|h5|npz|tar|zip)$',f['rfilename'],re.I)]
                label='Dataset files' if kind=='dataset' else 'Weight files'
            if samples: return {'url':url,'label':label+' · '+samples[0],'status':'file listed; execution/download untested'}
        except Exception: pass
        return {'url':url,'label':'Repository · implementation or data files unverified','status':'unverified'}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        return list(pool.map(inspect,list(repos.items())[:6]))
