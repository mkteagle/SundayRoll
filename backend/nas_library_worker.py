#!/usr/bin/env python3
"""Supervise the staged NAS importer independently of the API."""
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
import time

DATA = Path(os.environ.get('KINDRED_WORKER_DATA', '/app/data'))
SCRIPTS = Path(__file__).resolve().parent
# The staged importer copies files into managed storage. Require an explicit source.
SOURCE = os.environ.get('KINDRED_IMPORT_SOURCE', '')
if not SOURCE:
    sys.exit('KINDRED_IMPORT_SOURCE is unset; refusing to import. Set it to the '
             'tree you intend to copy into PHOTO_STORAGE_ROOT, or leave this '
             'worker stopped.')
if not Path(SOURCE).is_dir():
    sys.exit('KINDRED_IMPORT_SOURCE=' + SOURCE + ' does not exist; refusing to import.')


def status(**fields):
    fields['updated_at'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
    temporary = DATA / 'nas-worker-status.json.tmp'
    temporary.write_text(json.dumps(fields, indent=2))
    temporary.replace(DATA / 'nas-worker-status.json')


def launch(name, args):
    with (DATA / ('nas-worker-' + name + '.log')).open('a', buffering=1) as log:
        log.write('\n[worker] Starting ' + time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()) + '\n')
        return subprocess.Popen([sys.executable, '-u', *args], stdout=log, stderr=subprocess.STDOUT)


def run_pass():
    importer = launch('import', [str(SCRIPTS / 'resume_nas_library.py'), SOURCE,
                               '--progress', str(DATA / 'staged-import-progress.json')])
    try:
        status(phase='importing', pid=os.getpid(), import_pid=importer.pid, source=SOURCE)
        return importer.wait()
    finally:
        if importer.poll() is None:
            importer.terminate()
            try:
                importer.wait(timeout=30)
            except subprocess.TimeoutExpired:
                importer.kill()
                importer.wait()


def run():
    DATA.mkdir(parents=True, exist_ok=True)
    with (DATA / 'nas-library-worker.lock').open('a+') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('A NAS library worker is already running', flush=True)
            return 0
        attempt = 0
        while True:
            attempt += 1
            imported = run_pass()
            if imported == 0:
                status(phase='complete', import_exit=0, attempts=attempt)
                return 0
            status(phase='retry_wait', import_exit=imported,
                   attempts=attempt, retry_in_seconds=300)
            time.sleep(300)


if __name__ == '__main__':
    raise SystemExit(run())
