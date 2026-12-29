"""Local Game Studio deployment. No network or profile operations."""
import argparse, hashlib, json, shutil, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NAMES = ['game-'+x for x in 'studio docs concept market idea-review design-workshop simulation qa playtest'.split()]
DIRS = ['skills/'+x for x in NAMES]
KIT = 'skills/project-starter-kit/'
STARTER = KIT+'scripts/bootstrap_project.py'
DOC = KIT+'SKILL.md'
GLOBAL = 'AGENTS.md'
MANIFEST = 'game-studio-install.json'
TARGETS = DIRS+[STARTER,DOC,GLOBAL,MANIFEST]

def require(ok, reason):
    if not ok:
        raise ValueError(reason)

def digest(data):
    return hashlib.sha256(data).hexdigest()

def encoded(obj):
    return (json.dumps(obj, ensure_ascii=False, sort_keys=True, indent=2)+'\n').encode()

def safe(path):
    require(not path.is_symlink() and not path.is_junction(), 'linked path '+str(path))

def fingerprint(path):
    safe(path)
    if not path.exists():
        return None
    if path.is_file():
        return digest(path.read_bytes())
    require(path.is_dir(),'unexpected path '+str(path))
    entries={}
    for p in path.rglob('*'):
        safe(p)
        if p.is_file():
            entries[p.relative_to(path).as_posix()]=digest(p.read_bytes())
    return entries

def state(home):
    for key in TARGETS:
        for parent in (home/key).parents:
            safe(parent)
            if parent==home: break
    return {k:fingerprint(home/k) for k in TARGETS}

def copy(src,dst):
    dst.parent.mkdir(parents=True,exist_ok=True)
    if src.is_dir(): shutil.copytree(src,dst)
    else: shutil.copy2(src,dst)

def subset(home,output,keys):
    for k in keys:
        if (home/k).exists(): copy(home/k,output/k)

def compare(actual,expected,what):
    changed=[k for k in TARGETS if actual.get(k)!=expected.get(k)]
    require(not changed,what+' drift: '+', '.join(changed)+'. Preserved in place. Reconcile before retry.')

def insert_once(text,needle,addition):
    require(text.count(needle)==1,'starter template has changed')
    return text.replace(needle,addition+needle)

def assemble(home,stage,old):
    initial=old[MANIFEST] is None
    if initial:
        known=json.loads((ROOT/'integration/baseline.json').read_bytes())
        compare(old,{**known,GLOBAL:old[GLOBAL]},'unmanaged installation')
    else:
        manifest=json.loads((home/MANIFEST).read_bytes())
        require(manifest['source']==str(ROOT),'another installation source')
        compare(old,{**manifest['files'],MANIFEST:old[MANIFEST]},'installed files')
    for k in DIRS:
        files=fingerprint(ROOT/k)
        require(isinstance(files,dict) and 'SKILL.md' in files,'missing '+k)
        require(not any('__pycache__' in p or p.endswith('.pyc') for p in files),'generated files in '+k)
        copy(ROOT/k,stage/k)
    subset(home,stage,[DOC,STARTER,GLOBAL])
    integration=ROOT/'integration'
    patch={key:(integration/name).read_text(encoding='utf8') for key,name in
           [(STARTER,'starter.py.inc'),(DOC,'starter.md'),(GLOBAL,'AGENTS.block.md')]}
    code=(stage/STARTER).read_text(encoding='utf8')
    doc=(stage/DOC).read_text(encoding='utf8')
    rules=(stage/GLOBAL).read_bytes() if old[GLOBAL] else b''
    if initial:
        require(b'Game Studio engineering begin' not in rules,'unmanaged engineering block')
        code=insert_once(code,'    args = parser.parse_args()', '    parser.add_argument("--game", action="store_true", help="Use Game Studio documents.")\n')
        code=insert_once(code,'    if args.check:',patch[STARTER])
        doc=insert_once(doc,'## Workflow',patch[DOC]+'\n')
        rules+=b'\n\n'+patch[GLOBAL].encode()
    else:
        previous=manifest['patch']
        for k,data in [(STARTER,code),(DOC,doc),(GLOBAL,rules.decode())]:
            require(previous[k] and data.count(previous[k])==1,'ambiguous integration '+k)
        code=code.replace(previous[STARTER],patch[STARTER])
        doc=doc.replace(previous[DOC],patch[DOC])
        rules=rules.replace(previous[GLOBAL].encode(),patch[GLOBAL].encode())
    compile(code,STARTER,'exec')
    (stage/STARTER).write_bytes(code.encode())
    (stage/DOC).write_bytes(doc.encode())
    (stage/GLOBAL).write_bytes(rules)
    files=state(stage)
    del files[MANIFEST]
    (stage/MANIFEST).write_bytes(encoded(dict(source=str(ROOT),exclusive_skills=NAMES,files=files,patch=patch)))
    return state(stage)

def swap(home,stage,old,new,keys,tmp):
    compare(state(home),old,'concurrent change')
    applied=[]
    try:
        for k in keys:
            target=home/k
            saved=tmp/'displaced'/k
            saved.parent.mkdir(parents=True,exist_ok=True)
            require(fingerprint(target)==old[k],'concurrent drift '+k)
            if old[k] is not None: target.rename(saved)
            applied.append((target,saved))
            require(fingerprint(saved)==old[k],'concurrent drift during rename '+k)
            if new[k] is not None:
                target.parent.mkdir(parents=True,exist_ok=True)
                (stage/k).rename(target)
        compare(state(home),new,'deployment verification')
        for k in keys:
            require(fingerprint(tmp/'displaced'/k)==old[k],'concurrent drift after rename '+k)
    except BaseException:
        recovery=Path(tempfile.mkdtemp(dir=home.parent,prefix='.gs-recovery-'))
        print('Interrupted deployment. Preserved changed files in',recovery,file=sys.stderr)
        for target,saved in reversed(applied):
            if target.exists():
                recovered=recovery/target.relative_to(home)
                recovered.parent.mkdir(parents=True,exist_ok=True)
                target.rename(recovered)
            if saved.exists(): saved.rename(target)
        compare(state(home),old,'automatic recovery')
        raise

def run(action,home,backup):
    require(home.is_dir() and (home/'skills').is_dir(),'missing Codex home')
    require(not (backup==home or home in backup.parents or backup in home.parents),'backup must be separate')
    old=state(home)
    with tempfile.TemporaryDirectory(dir=home.parent,prefix='.gs-stage-') as d:
        tmp=Path(d)
        stage=tmp/'stage'
        if action=='rollback':
            info=json.loads((backup/'transaction.json').read_bytes())
            require(info['home']==str(home),'wrong backup destination')
            compare(old,info['after'],'installed files')
            new=info['before']
            compare(state(backup/'before'),new,'backup')
            subset(backup/'before',stage,TARGETS)
            compare(state(stage),new,'restoration')
        else:
            new=assemble(home,stage,old)
        keys=[k for k in TARGETS if old[k]!=new[k]]
        for k in keys:
            print('add' if old[k] is None else 'remove' if new[k] is None else 'update',k)
            if isinstance(old[k],dict) and isinstance(new[k],dict):
                for p in sorted(set(old[k])|set(new[k])):
                    if old[k].get(p)!=new[k].get(p): print('  ',p)
        if action=='verify': compare(old,new,'release')
        if not keys: print('unchanged')
        if action in ('verify','plan') or not keys: return
        if action=='install':
            backup.mkdir(parents=True,exist_ok=False)
            subset(home,backup/'before',TARGETS)
            compare(state(backup/'before'),old,'backup')
            (backup/'transaction.json').write_bytes(encoded(dict(home=str(home),before=old,after=new)))
            print('verified backup',backup,flush=True)
        swap(home,stage,old,new,keys,tmp)
        print(action,'verified',home)

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('action',choices=['plan','install','verify','rollback'])
    p.add_argument('--home',type=Path,required=True)
    p.add_argument('--backup',type=Path,required=True)
    args=p.parse_args()
    try: run(args.action,args.home.resolve(),args.backup.resolve())
    except (OSError,ValueError,KeyError,TypeError) as e:
        print(e,file=sys.stderr)
        sys.exit(1)
