"""Build and check the standalone page and static zip from a strict file list."""
import hashlib
import io
import sys
from zipfile import BadZipFile, ZipFile, ZipInfo
from server import STATIC, ROOT


def outputs():
    files = {name: (ROOT/name).read_bytes().replace(b"\r\n", b"\n") for name in (*STATIC, "LICENSE")}
    # Normalize the optional final blank line in license templates.
    files["LICENSE"] = files["LICENSE"].rstrip()+b"\n"
    archive = io.BytesIO()
    with ZipFile(archive, "w") as z:
        for name, data in files.items():
            info = ZipInfo(name, (2026, 12, 18, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            z.writestr(info, data)
    page = files["index.html"].decode()
    for name in STATIC:
        if name.endswith(".js"):
            page = page.replace(f'<script src="./{name}"></script>', "<script>"+files[name].decode()+"</script>")
    page = page.replace('<link rel="stylesheet" href="./style.css">', "<style>"+files["style.css"].decode()+"</style>")
    page += "\n<!--\n"+files["LICENSE"].decode()+"-->\n"
    if 'src="./' in page or 'href="./' in page:
        raise RuntimeError("Unexpected external resource in standalone page")
    artifacts = {"KLineAtlas-web.zip": archive.getvalue(), "KLineAtlas.html": page.encode()}
    artifacts["SHA256SUMS"] = "".join(hashlib.sha256(v).hexdigest()+"  "+k+"\n"
                                      for k, v in artifacts.items()).encode()
    return artifacts


def check_outputs(expected, root=ROOT):
    """Report every stale output in one pass, including changed ZIP members."""
    stale = []
    for name, data in expected.items():
        path = root / name
        if not path.is_file():
            stale.append(name + " (missing)")
            continue
        actual = path.read_bytes()
        if actual == data:
            continue
        details = ""
        if name == "KLineAtlas-web.zip":
            details = archive_diff(data, actual)
        stale.append(name + details)
    if stale:
        raise SystemExit("Please rebuild with python3 build.py: " + "; ".join(stale))


def archive_diff(expected, actual):
    """Diagnose a mismatch without extracting files to disk."""
    try:
        with ZipFile(io.BytesIO(expected)) as clean, ZipFile(io.BytesIO(actual)) as saved:
            if clean.namelist() != saved.namelist():
                return " (file list or order differs)"
            changed = []
            for item in clean.infolist():
                old = saved.getinfo(item.filename)
                if (old.compress_type != item.compress_type or
                        old.file_size != item.file_size or
                        saved.read(old) != clean.read(item)):
                    changed.append(item.filename)
            return " (" + (", ".join(changed) or "archive metadata differs") + ")"
    except (BadZipFile, RuntimeError, ValueError, EOFError):
        return " (unreadable archive)"


if __name__ == "__main__":
    artifacts = outputs()
    checking = "--check" in sys.argv
    if checking:
        check_outputs(artifacts)
    for key, value in artifacts.items():
        if not checking:
            (ROOT/key).write_bytes(value)
        print(key, len(value))
