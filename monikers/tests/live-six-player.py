#!/usr/bin/env python3
"""Bounded six-player production check. Run only against an owned test service.

No credentials are written or printed. At most six HTTP requests are in flight;
the short polling soak mimics a single room, not a denial-of-service load test.
Uses only the Python standard library.
"""
import argparse
import concurrent.futures
import collections
import json
import math
import statistics
import threading
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--base', required=True, help='Owned API origin, ending in /api')
    parser.add_argument('--origin', default='https://aditya9729.github.io')
    parser.add_argument('--soak-seconds', type=int, default=60)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    assert 10 <= args.soak_seconds <= 90
    base = args.base.rstrip('/')
    started = time.monotonic()
    lock = threading.Lock()
    slots = threading.BoundedSemaphore(6)
    metrics = []
    checks = []
    poll_errors = []
    players = []
    code = None
    stop = threading.Event()
    polling = []
    in_flight = 0
    max_in_flight = 0
    cleanup_failures = []
    result = {'status': 'running', 'player_count': 6, 'checks': checks, 'errors': []}

    def checkpoint():
        with lock:
            snapshot = dict(result)
            snapshot['checks'] = list(checks)
            snapshot['requests_completed'] = len(metrics)
            snapshot['elapsed_seconds'] = round(time.monotonic() - started, 2)
        Path(args.output).write_text(json.dumps(snapshot, indent=2) + '\n')

    def passed(name, **facts):
        checks.append({'name': name, 'passed': True, **facts})
        print('PASS ' + name + (' ' + json.dumps(facts) if facts else ''), flush=True)
        checkpoint()

    def request(path, method='GET', body=None, token=None, statuses=(200,), kind=None):
        nonlocal in_flight, max_in_flight
        headers = {'Origin': args.origin}
        if body is not None:
            headers['Content-Type'] = 'application/json'
        if token:
            headers['X-Room-Token'] = token
        raw = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(base + path, data=raw, method=method, headers=headers)
        with slots:
            with lock:
                assert len(metrics) < 990, 'Request budget exhausted'
                in_flight += 1
                max_in_flight = max(max_in_flight, in_flight)
            tick = time.monotonic()
            status = 0
            try:
                try:
                    response = urllib.request.urlopen(req, timeout=25)
                except urllib.error.HTTPError as error:
                    response = error
                status = response.status
                content = response.read().decode()
                try:
                    payload = json.loads(content) if content else None
                except json.JSONDecodeError:
                    raise AssertionError(f'{method} request returned non-JSON HTTP {status}') from None
                if status not in statuses:
                    error_code = payload.get('code', '') if isinstance(payload, dict) else ''
                    raise AssertionError(f'{kind or method}: unexpected HTTP {status} ({error_code})')
                assert response.headers.get('Access-Control-Allow-Origin') == args.origin, 'Missing expected CORS response'
                return status, payload
            finally:
                elapsed = (time.monotonic() - tick) * 1000
                with lock:
                    in_flight -= 1
                    metrics.append({'kind': kind or method, 'status': status, 'ms': elapsed})

    def action(player, command, statuses=(200,), action_id=None):
        status, payload = request(f'/rooms/{code}/actions', 'POST',
                                  {'id': action_id or str(uuid.uuid4()), 'action': command},
                                  player['token'], statuses, command['type'])
        return status, payload.get('view') if status == 200 else payload

    def get(player, kind='poll'):
        return request(f'/rooms/{code}', token=player['token'], kind=kind)[1]['view']

    def actor(player_id):
        return next(p for p in players if p['playerId'] == player_id)

    def total(state):
        return sum(t['score'] for t in state['teams'])

    def start_turn(state):
        giver = actor(state['turn']['giverId'])
        _, state = action(giver, {'type': 'begin-turn', 'turnId': state['turn']['id']})
        return giver, state

    try:
        health = request('/health', kind='health')[1]
        assert health['ok']
        _, created = request('/rooms', 'POST', {'name': 'Stress QA Host', 'settings': {'deckSize': 20, 'duration': 90}}, statuses=(201,), kind='create')
        players.append(created)
        code = created['view']['code']
        host = players[0]
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
            futures = [pool.submit(request, f'/rooms/{code}/join', 'POST', {'name': f'Stress QA {i}'}, None, (201,), 'join') for i in range(2, 7)]
            for f in concurrent.futures.as_completed(futures):
                players.append(f.result()[1])
            state = get(host)
            assert len(state['players']) == 6
            assert len({p['id'] for p in state['players']}) == 6
            assert [sum(p['team'] == team for p in state['players']) for team in (0, 1)] == [3, 3]
            passed('five simultaneous joins: six unique players, teams balanced 3–3')

            futures = [pool.submit(action, p, {'type': 'ready', 'ready': True}) for p in players[1:]]
            futures.append(pool.submit(action, host, {'type': 'settings', 'settings': {'soundEffects': False}}))
            for f in futures:
                f.result()
            state = get(host)
            assert len(state['players']) == 6 and state['settings']['soundEffects'] is False
            for f in [pool.submit(action, p, {'type': 'ready', 'ready': True}) for p in players[1:]]:
                f.result()
            state = get(host)
            assert all(p['ready'] for p in state['players'])
            _, state = action(host, {'type': 'start'})
            assert state['phase'] == 'ready' and state['deckCount'] == 20
            passed('six concurrent settings/readiness mutations preserve players and start correctly')

            giver, state = start_turn(state)
            first = state['currentCard']
            command = {'type': 'got-it', 'turnId': state['turn']['id'], 'currentCardId': first['id']}
            action_id = str(uuid.uuid4())
            duplicates = [pool.submit(action, giver, command, (200,), action_id) for _ in range(6)]
            duplicate_states = [f.result()[1] for f in duplicates]
            assert all(total(s) == first['points'] for s in duplicate_states)
            state = get(giver)
            assert state['turn']['guessedCount'] == 1
            passed('six simultaneous identical action retries score exactly once')

            second = state['currentCard']
            command = {'type': 'got-it', 'turnId': state['turn']['id'], 'currentCardId': second['id']}
            races = [pool.submit(action, giver, command, (200, 409)) for _ in range(6)]
            race_results = [f.result() for f in races]
            assert sum(status == 200 for status, _ in race_results) == 1
            assert all(status == 200 or data['code'] == 'stale_card' for status, data in race_results)
            state = get(giver)
            assert total(state) == first['points'] + second['points']
            assert state['turn']['guessedCount'] == 2
            passed('six racing fresh action IDs: one score, five stale-card rejections')
            for _ in range(2):
                _, state = action(giver, {'type': 'undo', 'turnId': state['turn']['id']})
            assert total(state) == 0 and state['remainingCount'] == 20
            _, state = action(host, {'type': 'end-turn', 'turnId': state['turn']['id']})
            _, state = action(host, {'type': 'next-turn'})
            giver, state = start_turn(state)

            soak_started = time.monotonic()
            soak_requests_start = len(metrics)
            last_revisions = {}
            current_giver = giver['playerId']
            def poller(player):
                while not stop.is_set():
                    try:
                        state = get(player, 'soak-poll')
                        assert state['currentCard'] is None, 'Guesser saw a private answer'
                        assert len(state['players']) == 6
                        assert state['revision'] >= last_revisions.get(player['playerId'], 0), 'Per-client revision went backwards'
                        assert all(t['score'] >= 0 for t in state['teams'])
                        last_revisions[player['playerId']] = state['revision']
                    except Exception as exc:
                        with lock:
                            poll_errors.append(f'{type(exc).__name__}: {exc}')
                        stop.set()
                        return
                    stop.wait(0.75)

            for player in players:
                if player['playerId'] != current_giver:
                    thread = threading.Thread(target=poller, args=(player,), daemon=True)
                    polling.append(thread)
                    thread.start()
            cycles = 0
            try:
                while time.monotonic() - soak_started < args.soak_seconds and not stop.is_set():
                    card = state['currentCard']
                    _, state = action(giver, {'type': 'got-it', 'turnId': state['turn']['id'], 'currentCardId': card['id']})
                    _, state = action(giver, {'type': 'undo', 'turnId': state['turn']['id']})
                    assert state['currentCard']['id'] == card['id'] and total(state) == 0
                    _, state = action(giver, {'type': 'skip', 'turnId': state['turn']['id'], 'currentCardId': card['id']})
                    cycles += 1
                    time.sleep(0.5)
            finally:
                stop.set()
                for thread in polling:
                    thread.join(timeout=30)
            assert not poll_errors, '; '.join(poll_errors)
            assert state['remainingCount'] == 20 and total(state) == 0
            passed('six-player polling soak with concurrent score/undo/skip', duration_seconds=round(time.monotonic() - soak_started, 2), requests=len(metrics)-soak_requests_start, score_undo_skip_cycles=cycles, poll_failures=len(poll_errors))
            _, state = action(host, {'type': 'end-turn', 'turnId': state['turn']['id']})
            assert state['remainingCount'] == 20
            _, state = action(host, {'type': 'next-turn'})

            ids = {1: set(), 2: set(), 3: set()}
            titles = {1: set(), 2: set(), 3: set()}
            expected = 0
            givers = set()
            correct_count = 0
            while state['phase'] != 'finished':
                if state['phase'] == 'ready':
                    giver, state = start_turn(state)
                    givers.add(giver['playerId'])
                elif state['phase'] == 'playing':
                    card = state['currentCard']
                    round_number = state['round']
                    assert card['id'] not in ids[round_number]
                    status, updated = action(giver, {'type': 'got-it', 'turnId': state['turn']['id'], 'currentCardId': card['id']}, statuses=(200, 409))
                    if status == 409:
                        state = get(giver)
                        assert state['phase'] == 'turn-end' and state['lastTurn']['reason'] == 'time', 'Unexpected score conflict without turn expiry'
                        continue
                    ids[round_number].add(card['id'])
                    titles[round_number].add(card['title'])
                    expected += card['points']
                    correct_count += 1
                    state = updated
                    if state['phase'] == 'playing' and state['turn']['guessedCount'] >= 5:
                        _, state = action(host, {'type': 'end-turn', 'turnId': state['turn']['id']})
                elif state['phase'] == 'turn-end':
                    _, state = action(host, {'type': 'next-turn'})
                elif state['phase'] == 'round-end':
                    assert len(ids[state['round']]) == 20
                    passed(f'round {state["round"]}: all 20 distinct cards scored')
                    _, state = action(host, {'type': 'next-round'})
                else:
                    raise AssertionError(f'Unexpected phase {state["phase"]}')
            assert correct_count == 60 and ids[1] == ids[2] == ids[3] and titles[1] == titles[2] == titles[3]
            assert total(state) == expected
            assert all(t['score'] == sum(t['roundScores']) for t in state['teams'])
            assert len(givers) == 6
            reconnects = [pool.submit(get, p, 'reconnect') for p in players]
            for f in reconnects:
                restored = f.result()
                assert restored['phase'] == 'finished' and restored['teams'] == state['teams']
            passed('complete six-player game: same deck in three rounds, scores preserved on six reconnects', correct_answers=correct_count, unique_givers=len(givers), total_points=expected, final_team_scores=[t['score'] for t in state['teams']])
            result['status'] = 'passed'
    except Exception as exc:
        result['status'] = 'failed'
        result['errors'].append(f'{type(exc).__name__}: {exc}')
        print('FAIL ' + result['errors'][-1], flush=True)
    finally:
        stop.set()
        for thread in polling:
            thread.join(timeout=30)
        if code:
            for player in reversed(players):
                try:
                    _, state = action(player, {'type': 'leave'})
                    assert state is None
                except Exception as exc:
                    cleanup_failures.append(f'{type(exc).__name__}: {exc}')
        with lock:
            latencies = sorted(m['ms'] for m in metrics)
            result['http_requests'] = len(metrics)
            result['http_status_counts'] = dict(collections.Counter(str(m['status']) for m in metrics))
            result['request_kind_counts'] = dict(collections.Counter(m['kind'] for m in metrics))
        result['max_concurrent_requests'] = max_in_flight
        result['cleanup_failures'] = cleanup_failures
        result['poll_failures'] = poll_errors
        result['latency_scope'] = 'Measured through the execution environment network; not a browser performance benchmark.'
        if latencies:
            result['latency_ms'] = {'min': round(latencies[0], 1), 'median': round(statistics.median(latencies), 1), 'p95': round(latencies[math.ceil(len(latencies)*.95)-1], 1), 'max': round(latencies[-1], 1)}
        result['elapsed_seconds'] = round(time.monotonic()-started, 2)
        if cleanup_failures:
            result['status'] = 'failed'
        checkpoint()
        print(json.dumps(result, indent=2), flush=True)
    return 0 if result['status'] == 'passed' else 1


if __name__ == '__main__':
    raise SystemExit(main())
