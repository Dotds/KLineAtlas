"""Build reproducible static and loopback editions with separate file lists."""
import argparse
import hashlib
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
BUNDLE = HERE / "KLineAtlas-Desk.zip"
LOCAL = HERE / "KLineAtlas-CN.zip"
MANIFEST = HERE / "SHA256SUMS"


def checksum(path):
    return hashlib.sha256(path.read_bytes()).hexdigest() + "  " + path.name + "\n"


def archive(path, assets, check):
    if check:
        with ZipFile(path) as bundle:
            if bundle.namelist() != [f.name for f in assets]:
                raise ValueError("分发包和构建文件列表不同")
            for f in assets:
                if bundle.read(f.name) != f.read_bytes():
                    raise ValueError("请重新打包 " + f.name)
    else:
        with ZipFile(path, "w") as bundle:
            for f in assets:
                entry = ZipInfo(f.name, date_time=(2026, 1, 1, 0, 0, 0))
                entry.create_system = 3
                entry.external_attr = 0o100644 << 16
                bundle.writestr(entry, f.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
    print("OK", len(assets), "files", checksum(path).strip())


def package(check):
    with tempfile.TemporaryDirectory() as tmp:
        dist = Path(tmp) / "dist"
        subprocess.run([sys.executable, str(HERE / "build.py"), str(dist)], check=True)
        archive(BUNDLE, sorted(dist.iterdir()), check)
    archive(LOCAL, [HERE / "ASHARE.md", HERE / "ashare.py", HERE.parent / "requirements-stock.txt",
                    HERE.parent / "LICENSE", BUNDLE], check)
    expected = checksum(BUNDLE) + checksum(LOCAL)
    if check:
        if MANIFEST.read_text() != expected:
            raise ValueError("校验值与分发包不一致")
    else:
        MANIFEST.write_text(expected)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="核对源码与两个分发包")
    package(parser.parse_args().check)
