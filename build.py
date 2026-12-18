"""Build and check the standalone page and static zip from a strict file list."""
from base64 import b64encode
import hashlib
import io
import sys
from zipfile import ZipFile, ZipInfo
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
    page = page.replace('href="./example.csv" download', 'href="data:text/csv;base64,'+
                        b64encode(files["example.csv"]).decode()+'" download="example.csv"')
    page += "\n<!--\n"+files["LICENSE"].decode()+"-->\n"
    if 'src="./' in page or 'href="./' in page:
        raise RuntimeError("Unexpected external resource in standalone page")
    artifacts = {"KLineAtlas-web.zip": archive.getvalue(), "KLineAtlas.html": page.encode()}
    artifacts["SHA256SUMS"] = "".join(hashlib.sha256(v).hexdigest()+"  "+k+"\n"
                                      for k, v in artifacts.items()).encode()
    return artifacts


if __name__ == "__main__":
    for key, value in outputs().items():
        if "--check" in sys.argv:
            if (ROOT/key).read_bytes() != value:
                raise SystemExit("Please rebuild "+key)
        else:
            (ROOT/key).write_bytes(value)
        print(key, len(value))
