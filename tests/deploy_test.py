from pathlib import Path
import sys, subprocess, unittest, tempfile, shutil, hashlib, json
BASE=Path.home()/'Documents/Codex'
REVIEW=BASE/'2026-12-25/new-chat/work/v24/stage/game-idea-review'
STARTER=BASE/'2026-12-29/game-studio-design/work/skills-2613d6d/project-starter-kit'
def snapshot(folder):
    return {x.relative_to(folder):x.read_bytes() for x in folder.rglob('*') if x.is_file()}

class Installer(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        self.home=self.root/'sandbox'
        self.back=self.root/'back'
        self.skills=self.home/'skills'
        self.starter=self.skills/'project-starter-kit/scripts/bootstrap_project.py'
        shutil.copytree(REVIEW,self.skills/REVIEW.name)
        shutil.copytree(STARTER,self.skills/STARTER.name)
        (self.home/'AGENTS.md').write_bytes(b'# Reports\r\nKeep me.\r\n')
        (self.home/'game-studio').mkdir()
        (self.home/'game-studio/preferences.md').write_bytes(b'PRIVATE')
        self.old=snapshot(self.home)
    def cmd(self,*args,ok=True):
        r=subprocess.run([sys.executable,'-X','utf8',*map(str,args)],encoding='utf8',capture_output=True)
        self.assertEqual(r.returncode==0,ok,r.stdout+r.stderr)
        return r.stdout+r.stderr
    def deploy(self,action,ok=True):
        return self.cmd('tools/deploy.py',action,'--home',self.home,'--backup',self.back,ok=ok)
    def test_roundtrip(self):
        self.assertIn('game-idea-review',self.deploy('plan'))
        self.assertEqual(self.old,snapshot(self.home))
        self.deploy('install')
        self.deploy('verify')
        self.assertTrue((self.home/'AGENTS.md').read_bytes().startswith(self.old[Path('AGENTS.md')]))
        self.assertEqual(len(list(self.skills.glob('game-*/SKILL.md'))),9)
        self.assertFalse(any('preferences.md' in str(p) for p in snapshot(self.back)))
        self.assertIn('unchanged',self.deploy('plan'))
        self.deploy('rollback')
        self.assertEqual(self.old,snapshot(self.home))
    def test_manual_change(self):
        path=self.skills/'game-idea-review/SKILL.md'
        path.write_bytes(b'My local draft')
        self.assertIn('drift',self.deploy('install',False))
        self.assertEqual(path.read_bytes(),b'My local draft')
        self.assertFalse(self.back.exists())
    def test_drift_after_install_and_damaged_backup(self):
        self.deploy('install')
        path=self.skills/'game-studio/SKILL.md'
        orig=path.read_bytes()
        path.write_bytes(b'edited')
        self.assertIn('drift',self.deploy('rollback',False))
        self.assertEqual(path.read_bytes(),b'edited')
        path.write_bytes(orig)
        (self.back/'before/AGENTS.md').write_bytes(b'corrupt')
        self.assertIn('backup',self.deploy('rollback',False))
        self.deploy('verify')
    def test_interrupted_install(self):
        from unittest.mock import patch
        sys.path.insert(0,'tools')
        import deploy
        rename=Path.rename
        def interrupted(path,dest):
            if dest==self.starter and 'stage' in path.parts:
                (self.skills/'game-studio/SKILL.md').write_bytes(b'concurrent edit')
                raise PermissionError('injected write failure')
            return rename(path,dest)
        with patch.object(Path,'rename',interrupted):
            with self.assertRaisesRegex(PermissionError,'injected'):
                deploy.run('install',self.home,self.back)
        self.assertEqual(self.old,snapshot(self.home))
        self.assertTrue(b'concurrent edit' in snapshot(self.root).values())
    def test_update_while_displacing_original(self):
        from unittest.mock import patch
        sys.path.insert(0,'tools')
        import deploy
        rename=Path.rename
        def last_edit(path,dest):
            if path==self.starter:
                with path.open('ab') as f: f.write(b'# latest local edit')
            return rename(path,dest)
        with patch.object(Path,'rename',last_edit):
            with self.assertRaisesRegex(ValueError,'drift'):
                deploy.run('install',self.home,self.back)
        self.assertTrue(self.starter.read_bytes().endswith(b'# latest local edit'))
        self.assertEqual((self.home/'AGENTS.md').read_bytes(),self.old[Path('AGENTS.md')])
    def test_refresh(self):
        clone=self.root/'source'
        for sub in ('integration','tools','skills'):
            shutil.copytree(sub,clone/sub)
        def run(mode,ok=True):
            return self.cmd(clone/'tools/deploy.py',mode,'--home',self.home,'--backup',self.root/mode,ok=ok)
        run('install')
        for name in ('AGENTS.block.md','starter.md','starter.py.inc'):
            with (clone/'integration'/name).open('a') as f:f.write('# revision two\n')
        self.assertIn('drift',run('verify',False))
        self.cmd(clone/'tools/deploy.py','install','--home',self.home,'--backup',self.root/'second')
        run('verify')
        for p in (self.home/'AGENTS.md',self.starter,self.skills/'project-starter-kit/SKILL.md'):
            self.assertEqual(p.read_bytes().count(b'revision two'),1)
    def test_preserve_preexisting_backup(self):
        self.back.mkdir()
        marker=self.back/'private'
        marker.write_bytes(b'do not replace')
        self.deploy('install',False)
        self.assertEqual(marker.read_bytes(),b'do not replace')
        self.assertEqual(self.old,snapshot(self.home))
    def test_starter(self):
        self.deploy('install')
        game=self.root/'game'
        def start(*args,ok=True):return self.cmd(self.starter,'--game','--target',game,*args,ok=ok)
        start('--dry-run')
        self.assertFalse(game.exists())
        start()
        start('--check')
        state=snapshot(game)
        self.assertEqual(len(state),3)
        index=state[Path('docs/README.md')].decode()
        self.assertNotIn('Current checkpoint',index)
        start()
        self.assertEqual(snapshot(game),state)
        (game/'docs/shared/VISION.md').unlink()
        start('--check',ok=False)
        generic=self.root/'generic'
        self.cmd(self.starter,'--target',generic)
        self.cmd(self.starter,'--target',generic,'--check')
        self.assertTrue((generic/'docs/ROADMAP.md').exists())
if __name__=='__main__':unittest.main(verbosity=2)
