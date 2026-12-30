"""Offline tests of atlasctl qq. Run with python3 -I -B test-qq.py."""
from contextlib import ExitStack
from io import StringIO
import json
import os
from pathlib import Path
import runpy
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
CLI = ROOT / 'app/atlasctl'
ACCOUNT = '100000005@qq.com'
FAKE_CODE = 'abcdefghijklmnoq'


class QQSetup(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(dir=ROOT)
        self.addCleanup(folder.cleanup)
        self.home = Path(folder.name)
        self.cfg = self.home / '.config/klineatlas'
        self.cfg.mkdir(parents=True, mode=0o700)
        self.pin = self.cfg / 'recipient'
        self.pin.write_text(ACCOUNT + '\n')
        self.live = self.cfg / 'mail.json'
        self.old = b'{"test":"prior"}\n'
        self.live.write_bytes(self.old)
        self.live.chmod(0o600)
        self.attempts = []

    def invoke(self, success=True, stdin=True, stdout=True):
        def fake_sender(argv, *, input, env, **options):
            directory = Path(env['ATLAS_CONFIG_DIR'])
            if self.cfg not in directory.parents:
                raise RuntimeError('Unexpected SMTP config directory')
            candidate = directory / 'mail.json'
            self.attempts.append(dict(
                old=self.live.read_bytes(), pin=env.get('ATLAS_PIN'),
                trial=json.loads(candidate.read_text()), mode=stat.S_IMODE(candidate.stat().st_mode),
                folder=stat.S_IMODE(directory.stat().st_mode), event=json.loads(input),
                argv=argv, env=env,
            ))
            result = {'ok': True} if success else {'ok': False, 'code': 'AUTH', 'retry': False}
            return subprocess.CompletedProcess(argv, int(not success), stdout=json.dumps(result).encode())

        captured = StringIO()
        error = None
        with ExitStack() as stack:
            stack.callback(os.umask, os.umask(0o022))
            stack.enter_context(patch.dict(os.environ, {'HOME': str(self.home), 'PATH': '/usr/bin:/bin'}, clear=True))
            stack.enter_context(patch.object(sys, 'argv', [str(CLI), 'qq']))
            stack.enter_context(patch.object(sys, 'stdin', StringIO()))
            stack.enter_context(patch.object(sys, 'stdout', captured))
            stack.enter_context(patch.object(sys, 'stderr', captured))
            stack.enter_context(patch.object(sys.stdin, 'isatty', return_value=stdin))
            stack.enter_context(patch.object(sys.stdout, 'isatty', return_value=stdout))
            self.prompt = stack.enter_context(patch('getpass.getpass', return_value=FAKE_CODE))
            self.input = stack.enter_context(patch('builtins.input', side_effect=EOFError))
            self.sender = stack.enter_context(patch('subprocess.run', side_effect=fake_sender))
            stack.enter_context(patch('socket.socket.connect', side_effect=RuntimeError('offline')))
            stack.enter_context(patch('socket.getaddrinfo', side_effect=RuntimeError('offline')))
            try:
                runpy.run_path(str(CLI), run_name='__main__')
            except SystemExit as ex:
                error = ex.code
        self.assertNotIn(FAKE_CODE, captured.getvalue() + str(error))
        self.assertEqual(self.pin.read_text(), ACCOUNT + '\n')
        self.assertEqual(sorted(p.name for p in self.cfg.iterdir()), ['mail.json', 'recipient'])
        self.input.assert_not_called()
        return error

    def test_accepted(self):
        self.assertIn(self.invoke(), (None, 0))
        self.prompt.assert_called_once()
        self.sender.assert_called_once()
        attempt, = self.attempts
        self.assertEqual(attempt['old'], self.old)
        self.assertEqual(attempt['pin'], str(self.pin))
        self.assertEqual(attempt['mode'], 0o600)
        self.assertEqual(attempt['folder'], 0o700)
        self.assertEqual(stat.S_IMODE(self.live.stat().st_mode), 0o600)
        self.assertEqual(attempt['trial'], dict(host='smtp.qq.com', port=465, mode='ssl',
                          user=ACCOUNT, sender=ACCOUNT, recipient=ACCOUNT, password=FAKE_CODE))
        self.assertEqual(json.loads(self.live.read_text()), attempt['trial'])
        self.assertEqual(Path(attempt['argv'][2]), CLI.parent / 'mail.py')
        self.assertNotIn(FAKE_CODE, repr((attempt['argv'], attempt['env'], attempt['event'])))
        event = attempt['event']
        self.assertEqual(set(event), {'at', 'key', 'title', 'body'})
        self.assertIsInstance(event['at'], int)
        self.assertTrue(event['key'].startswith('test/'))
        self.assertIn('测试', event['title'])
        self.assertLess(len(event['body']), 150)
        self.assertNotIn(ACCOUNT, repr(event))

    def test_rejected_keeps_previous(self):
        self.assertNotIn(self.invoke(success=False), (None, 0))
        self.sender.assert_called_once()
        self.assertEqual(self.live.read_bytes(), self.old)
        self.assertEqual(len(self.attempts), 1)

    def test_private_terminal_required(self):
        for stdin, stdout in [(False, True), (True, False)]:
            with self.subTest(stdin=stdin, stdout=stdout):
                self.assertNotIn(self.invoke(stdin=stdin, stdout=stdout), (None, 0))
                self.prompt.assert_not_called()
                self.sender.assert_not_called()
                self.assertEqual(self.live.read_bytes(), self.old)


if __name__ == '__main__':
    unittest.main()
