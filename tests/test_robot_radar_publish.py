"""Regression checks for independent Radar data integrity and publication scope.

Run: python3 -m unittest discover -s tests -p 'test_robot_radar_publish.py' -v
All fixtures live in temporary directories; no network publication is performed.
"""
import copy
from datetime import datetime, timedelta, timezone
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

MODULE = Path(__file__).resolve().parents[1] / 'robot/radar_publish.py'
spec = importlib.util.spec_from_file_location('radar_publish', MODULE)
radar = importlib.util.module_from_spec(spec)
spec.loader.exec_module(radar)

T0 = '2026-01-01T10:00:00Z'
T1 = '2026-01-01T11:00:00Z'
T2 = '2026-01-01T12:00:00Z'
TEMPLATE = '<!doctype html><title>Radar</title>{{RADAR_CHECKED_AT}}<main>{{RADAR_ENTRIES}}</main><ul>{{RADAR_LANDSCAPE}}</ul><script type="application/json">{{RADAR_DATA_JSON}}</script>'


def signal(**changes):
    value = {'id': 'test-policy', 'title': 'A policy timing study', 'organization': 'Public Research Lab',
             'kind': 'research', 'url': 'https://arxiv.org/abs/2512.12345v1',
             'summary': 'Author-reported timing evidence, with an explicitly limited transfer claim.',
             'topics': ['Policy learning', 'Latency'], 'source_date': '2025-12-20', 'evidence': 'paper'}
    value.update(changes)
    return value


def batch(at=T0, entries=None, **changes):
    value = {'checked_at': at, 'entries': [signal()] if entries is None else entries}
    value.update(changes)
    return value


class RadarIntegrity(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='robot-radar-test-')
        self.repo = Path(self.temp.name) / 'repo'
        self.root = self.repo / 'robot/radar'
        self.root.mkdir(parents=True)
        (self.root / 'template.html').write_text(TEMPLATE)

    def tearDown(self):
        self.temp.cleanup()

    def files(self):
        return {str(p.relative_to(self.root)): p.read_bytes() for p in self.root.rglob('*') if p.is_file()}

    def history(self):
        return radar.read_json(self.root / 'history/index.json')

    def test_identical_retry_is_exact_noop(self):
        count, first = radar.apply(batch(), self.root)
        self.assertGreater(count, 0)
        old = self.files()
        count, second = radar.apply(batch(), self.root)
        self.assertEqual(count, 0)
        self.assertEqual(first, second)
        self.assertEqual(old, self.files())
        count, _ = radar.render(self.root)
        self.assertEqual(count, 0)

    def test_retry_in_new_python_process_is_byte_identical(self):
        script = self.repo / 'robot/radar_publish.py'
        script.write_bytes(MODULE.read_bytes())
        update = Path(self.temp.name) / 'update.json'
        update.write_text(radar.encode(batch()))
        for seed in ['1', '2']:
            subprocess.run([sys.executable, str(script), 'apply', str(update)], check=True, capture_output=True,
                           env={**os.environ, 'PYTHONHASHSEED': seed})
            if seed == '1':
                first = self.files()
        self.assertEqual(first, self.files())

    def test_arxiv_abs_pdf_html_deduplicate_without_revision(self):
        radar.apply(batch(), self.root)
        aliases = [signal(id='alternate-id', url='https://arxiv.org/pdf/2512.12345v1.pdf?utm_source=x'),
                   signal(id='third-id', url='https://arxiv.org/html/2512.12345v1')]
        _, data = radar.apply(batch(T1, aliases), self.root)
        self.assertEqual(len(data['entries']), 1)
        item = data['entries'][0]
        self.assertEqual(item['id'], 'test-policy')
        self.assertEqual(item['first_seen_at'], T0)
        self.assertEqual(item['last_seen_at'], T1)
        self.assertEqual(item['updated_at'], T0)
        self.assertEqual(self.history()['entries'], {})
        self.assertEqual(item['url'], signal()['url'])

    def test_tracking_query_is_removed_but_secret_query_is_rejected(self):
        row = signal(url='https://lab.example.org/report?dataset=robot&utm_campaign=daily&fbclid=abc')
        _, data = radar.apply(batch(entries=[row]), self.root)
        self.assertEqual(data['entries'][0]['url'], 'https://lab.example.org/report?dataset=robot')
        with self.assertRaisesRegex(ValueError, 'Credential'):
            radar.public_url('https://lab.example.org/report?access_token=private')

    def test_material_revision_archives_previous_row(self):
        _, before = radar.apply(batch(), self.root)
        revised = signal(url='https://arxiv.org/html/2512.12345v2', summary='Revised, source-verified comparison at the same physical trial budget.', source_date='2025-12-30', date_note='Revision date; original preprint December 20.')
        _, after = radar.apply(batch(T1, [revised]), self.root)
        item = after['entries'][0]
        self.assertEqual(item['first_seen_at'], T0)
        self.assertEqual(item['updated_at'], T1)
        paths = self.history()['entries']['test-policy']
        self.assertEqual(len(paths), 1)
        old = radar.read_json(self.root / paths[0])
        self.assertEqual(old['previous'], before['entries'][0])
        self.assertIn('summary', old['changed_fields'])
        self.assertIn('url', old['changed_fields'])
        before_files = self.files()
        self.assertEqual(radar.apply(batch(T1, [revised]), self.root)[0], 0)
        self.assertEqual(before_files, self.files())
        self.assertIn('Earlier summary (1)', (self.root / 'index.html').read_text())

    def test_quiet_check_keeps_prior_entries_and_no_version_churn(self):
        _, before = radar.apply(batch(), self.root)
        _, after = radar.apply(batch(T1, []), self.root)
        self.assertEqual(after['entries'], before['entries'])
        self.assertEqual(after['checked_at'], T1)
        self.assertEqual(self.history()['entries'], {})
        _, observed = radar.apply(batch(T2), self.root)
        self.assertEqual(observed['entries'][0]['updated_at'], T0)
        self.assertEqual(observed['entries'][0]['last_seen_at'], T2)
        self.assertEqual(self.history()['entries'], {})

    def test_ideas_can_cite_the_same_paper_without_overwriting_it(self):
        ideas = [signal(id='delay-ablation', kind='idea', evidence='proposal', source_date=None),
                 signal(id='camera-ablation', kind='idea', evidence='proposal', source_date=None)]
        _, data = radar.apply(batch(entries=[signal(), *ideas]), self.root)
        self.assertEqual(len(data['entries']), 3)
        self.assertEqual({x['kind'] for x in data['entries']}, {'research', 'idea'})
        self.assertEqual(radar.apply(batch(entries=[signal(), *ideas]), self.root)[0], 0)
        page = (self.root / 'index.html').read_text()
        self.assertIn('Our idea', page)
        self.assertIn('Our proposal', page)
        with self.assertRaisesRegex(ValueError, 'another source or idea'):
            radar.apply(batch(T1, [signal(kind='idea', evidence='proposal')]), self.root)

    def test_known_arxiv_identity_cannot_be_reassigned_at_project_url(self):
        row = signal(url='https://lab.example.org/project', arxiv_id='2512.12345')
        radar.apply(batch(entries=[row]), self.root)
        before = self.files()
        changed = {**row, 'arxiv_id': '2512.99999'}
        with self.assertRaisesRegex(ValueError, 'cannot be reassigned'):
            radar.apply(batch(T1, [changed]), self.root)
        self.assertEqual(before, self.files())

    def test_invalid_batch_does_not_partially_write(self):
        radar.apply(batch(), self.root)
        before = self.files()
        bad_urls = ['http://example.org/paper', 'https://127.0.0.1/paper', 'https://10.0.0.1/paper',
                    'https://host.local/paper', 'https://user:secret@example.org/paper', 'https://2130706433/paper',
                    'javascript:alert(1)', 'https://example.org/paper?api_key=secret']
        for url in bad_urls:
            with self.subTest(url=url), self.assertRaises(ValueError):
                radar.apply(batch(T1, [signal(id='new-valid', url='https://example.org/new'), signal(id='bad-source', url=url)]), self.root)
            self.assertEqual(before, self.files())
        with self.assertRaises(ValueError):
            radar.apply(batch(T1, [signal(summary='<script>alert(1)</script>')]), self.root)
        with self.assertRaises(ValueError):
            radar.apply(batch('2026-01-01T11:00:00'), self.root)
        with self.assertRaises(ValueError):
            radar.apply(batch((datetime.now(timezone.utc) + timedelta(days=1)).isoformat()), self.root)
        self.assertEqual(before, self.files())

    def test_stale_and_conflicting_same_timestamp_are_rejected(self):
        radar.apply(batch(T1), self.root)
        before = self.files()
        for update in [batch(T0), batch(T1, [signal(summary='A conflicting same-time overwrite.')])]:
            with self.assertRaises(ValueError):
                radar.apply(update, self.root)
        self.assertEqual(before, self.files())

    def test_write_failure_restores_all_existing_public_files(self):
        radar.apply(batch(), self.root)
        before = self.files()
        original = radar.os.replace
        count = 0
        def fail_once(a, b):
            nonlocal count
            count += 1
            if count == 2:
                raise OSError('Injected replacement failure')
            return original(a, b)
        with mock.patch.object(radar.os, 'replace', side_effect=fail_once), self.assertRaises(OSError):
            radar.apply(batch(T1, [signal(summary='A materially changed comparison for transaction regression.')]), self.root)
        self.assertEqual(before, self.files())

    def test_optional_supporting_sources_and_landscape_evidence_are_retained(self):
        company = {'id': 'public-lab', 'name': 'Public Lab', 'category': 'Robot learning', 'focus': 'A source-supported scope.',
                   'source_url': 'https://lab.example.org/research', 'source_title': 'Research page', 'source_date': None,
                   'evidence': 'company_report', 'evidence_note': 'The source reports the scope; no independent benchmark is claimed.', 'watch_for': 'A comparable physical evaluation.'}
        _, data = radar.apply(batch(entries=[signal(related_source='https://lab.example.org/method')], landscape=[company]), self.root)
        self.assertEqual(data['landscape'][0]['evidence_note'], company['evidence_note'])
        page = (self.root / 'index.html').read_text()
        self.assertIn('Supporting source', page)
        self.assertIn(company['evidence_note'], page)
        company['focus'] = 'A revised source-supported scope.'
        radar.apply(batch(T1, [], landscape=[company]), self.root)
        self.assertEqual(len(self.history()['landscape']['public-lab']), 1)

    def test_bundle_excludes_code_assets_other_sites_and_private_files(self):
        def git(*args):
            subprocess.run(['git', '-C', str(self.repo), *args], check=True, capture_output=True)
        git('init', '-b', 'main')
        git('config', 'user.email', 'radar-test@example.invalid')
        git('config', 'user.name', 'Radar Test')
        git('add', '.'); git('commit', '-m', 'Fixture template')
        radar.apply(batch(), self.root)
        (self.root / 'radar.css').write_text('/* unrelated code change */')
        (self.root / 'source.pdf').write_bytes(b'private fixture')
        (self.root / 'private.json').write_text('{}')
        (self.repo / 'robot/index.html').write_text('Unrelated daily edition')
        out = Path(self.temp.name) / 'bundle.json'
        radar.bundle(out, T0, self.root)
        value = radar.read_json(out)
        paths = {x['path'] for x in value['tree_elements']}
        self.assertEqual(paths, {'robot/radar/data.json', 'robot/radar/index.html', 'robot/radar/history/index.json'})
        self.assertTrue(value['parent'] and value['base_tree'])
        self.assertEqual(value['repository'], 'aditya9729/aditya9729.github.io')
        with self.assertRaises(ValueError):
            radar.bundle(self.repo / 'private-bundle.json', T0, self.root)

    def test_interrupted_scoped_push_can_retry_but_unrelated_commit_cannot(self):
        def git(*args):
            return subprocess.check_output(['git', '-C', str(self.repo), *args], stderr=subprocess.DEVNULL, text=True).strip()
        git('init', '-b', 'main')
        git('config', 'user.email', 'radar-test@example.invalid')
        git('config', 'user.name', 'Radar Test')
        git('add', '.'); git('commit', '-m', 'Fixture template')
        remote = Path(self.temp.name) / 'remote.git'
        subprocess.run(['git', 'init', '--bare', str(remote)], check=True, capture_output=True)
        git('remote', 'add', 'origin', str(remote)); git('push', '-u', 'origin', 'main')
        radar.apply(batch(), self.root)
        original = subprocess.run
        def fail_push(command, *args, **kwargs):
            if 'push' in command:
                raise subprocess.CalledProcessError(1, command)
            return original(command, *args, **kwargs)
        with mock.patch.object(radar.subprocess, 'run', side_effect=fail_push), self.assertRaises(subprocess.CalledProcessError):
            radar.push(T0, self.root)
        head = git('rev-parse', 'HEAD')
        self.assertNotEqual(git('ls-remote', 'origin', 'refs/heads/main').split()[0], head)
        self.assertEqual(radar.apply(batch(), self.root)[0], 0)
        self.assertGreater(radar.push(T0, self.root), 0)
        self.assertEqual(git('ls-remote', 'origin', 'refs/heads/main').split()[0], head)
        (self.repo / 'unrelated.txt').write_text('Do not publish unrelated work')
        git('add', 'unrelated.txt'); git('commit', '-m', 'Unrelated local change')
        with self.assertRaisesRegex(ValueError, 'Remote main differs'):
            radar.push(T1, self.root)
        self.assertEqual(git('ls-remote', 'origin', 'refs/heads/main').split()[0], head)


if __name__ == '__main__':
    unittest.main()
