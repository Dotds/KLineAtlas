# Check the CLI in an isolated home and PTY, using non-credential test values only.
import os,sys,subprocess,tempfile,select,time,termios,pty,pathlib,signal
assert sys.argv[1] in ("live","cancel","demo")
case=sys.argv[1]
with tempfile.TemporaryDirectory() as home:
    m,s=pty.openpty()
    proc=subprocess.Popen(["/bin/zsh","-f","./OKX只读配置.command"],stdin=s,stdout=s,stderr=s,env={"PATH":os.environ["PATH"],"HOME":home},start_new_session=True)
    data=b""
    def read_until(needle):
        global data
        deadline=time.monotonic()+4
        while needle not in data:
            if time.monotonic()>deadline: raise RuntimeError("test timeout",data.decode(errors='replace')[:900])
            if select.select([m],[],[],0.1)[0]:data+=os.read(m,8192)
    try:
        for i,line in enumerate(['1','n' if case!='demo' else 'y','readonly','DUMMY_TEST_ONE','DUMMY_TEST_TWO','DUMMY_TEST_THREE'],1):
            read_until((str(i)+'/6 ').encode())
            assert not (termios.tcgetattr(s)[3]&termios.ECHO)
            if i==4 and case=='cancel':line=''
            os.write(m,(line+'\n').encode())
            if (case=='demo' and i==2) or (case=='cancel' and i==4):break
        if case == 'demo':
            read_until('你选中了模拟盘'.encode())
            data = b""
            # Wait for a second run before choosing demo again.
            time.sleep(0.5)
            os.write(m,b"1\n")
            read_until(b"2/6 ")
            os.write(m,b"y\n")
        proc.wait(timeout=4)
        if case=='live':read_until("权限 600".encode())
        assert (proc.returncode==0)==(case=='live')
        assert b'DUMMY_TEST' not in data
        assert (pathlib.Path(home)/'.okx'/'config.toml').exists()==(case=='live')
        print(case, 'OK: no echo, expected file and exit status')
    finally:
        if proc.poll() is None:os.killpg(proc.pid,signal.SIGTERM)
        os.close(s);os.close(m)
