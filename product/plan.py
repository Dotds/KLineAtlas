"""Validate the planning snapshot and derive its JSON index and portable handoff."""
from pathlib import Path
from collections import Counter
from zipfile import ZipFile, ZipInfo, ZIP_STORED
import argparse
import io
import json
import re

ROOT = Path(__file__).resolve().parent
VERSIONS = [f"0.{n}" for n in range(8, 19)] + ["1.0"]
PDF = "KLineAtlas-Plan.pdf"
BUNDLE = "KLineAtlas-Handoff.zip"


def require(ok, message):
    if not ok:
        raise ValueError(message)


def records(s, pattern):
    return [[field.strip() for field in line.strip("|").split("|")]
            for line in s.splitlines() if re.match(r"^\| (?:" + pattern + r")", line)]


def collect():
    base = (ROOT/"BASELINE.md").read_text()
    access = (ROOT/"ACCESS.md").read_text()
    main = (ROOT/"README.md").read_text()
    base_rows = records(base, r"B\d+ ")
    isolation = records(access, r"ISO-\d+ ")
    require([a[0] for a in base_rows] == [f"B{i:02}" for i in range(1, 22)], "baseline")
    require([a[0] for a in isolation] == [f"ISO-{i:02}" for i in range(1, 15)], "isolation")
    entries = {a[0].split("]")[0].removeprefix("[v"): a for a in records(main, r"\[v\d")}
    all_ids = set()
    data = []
    require(list(entries) == VERSIONS, "roadmap order")
    for v in VERSIONS:
        file = f"releases/v{v}.md"
        doc = (ROOT/file).read_text()
        title = doc.splitlines()[0].split("　", 1)[1]
        require(title == entries[v][1] and file in entries[v][0], file + " title")
        meta = doc.splitlines()[2].split(" · ")
        require(len(meta) == 4, file + " metadata")
        linked = re.findall(r"B\d+", meta[2])
        require(linked and set(linked) <= {a[0] for a in base_rows}, file + " baseline")
        section = {block.split("\n", 1)[0]: block.split("\n", 1)[1].strip()
                   for block in doc.split("\n## ")[1:]}
        requirements = records(section["功能需求"], r"R\d+-")
        cases = records(section["验收用例"], r"AC\d+-")
        require(len(requirements) == len(cases) == 6, file + " incomplete")
        tasks = []
        for i, (r, a) in enumerate(zip(requirements, cases), 1):
            suffix = ("100" if v == "1.0" else v.split(".")[1].zfill(2)) + "-" + str(i)
            require(len(r) == 4 and len(a) == 3 and all(r+a), file + " columns")
            require(r[0] == a[1] == "R"+suffix and a[0] == "AC"+suffix, file + " ids")
            require(r[0] not in all_ids and r[1] in {"P0","P1"}, r[0])
            all_ids.add(r[0])
            tasks.append(dict(id=r[0], priority=r[1], title=r[2], rule=r[3],
                              test_id=a[0], expected=a[2]))
        data.append(dict(version=v, title=title, file=file, status=meta[0],
                         dependencies=meta[1].removeprefix("前置 "), baseline=linked,
                         flag=meta[3].split("`")[1], outcome=entries[v][2],
                         goal=section["用户目标"], flow=section["主流程"], tasks=tasks,
                         design=section["数据与实现"], exceptions=section["异常与边界"],
                         rollout=section["上线与回退"], excludes=section["明确不做"]))
    require(len({d["flag"] for d in data}) == len(data), "duplicate flag")
    return dict(schema="klineatlas-plan/1", as_of="2026-12-21",
                baseline_commit="2d2254dbb4a1fedf923e21b71972444a8707c09b",
                baseline=[dict(id=r[0], state=r[1], detail=r[2]) for r in base_rows],
                isolation=[dict(id=r[0], scenario=r[1], expected=r[2]) for r in isolation],
                releases=data)


def put(path, body, check):
    if check:
        require(path.exists() and path.read_bytes() == body, "regenerate "+path.name)
    else:
        path.write_bytes(body)


def pack():
    pdf = ROOT/PDF
    require(pdf.exists(), "build PDF first")
    files = sorted([*ROOT.rglob("*.md"), ROOT/"backlog.json", ROOT/"plan.py",
                    ROOT/"book.py", pdf, ROOT.parent/"LICENSE",
                    ROOT.parent/"service"/"README.md", ROOT.parent/"service"/"DEPLOY.md",
                    ROOT.parent/"TESTING.md", ROOT.parent/"CHANGELOG.md"])
    out = io.BytesIO()
    with ZipFile(out, "w") as z:
        for f in files:
            item = ZipInfo(f.relative_to(ROOT.parent).as_posix(), (2026, 12, 21, 0, 0, 0))
            item.compress_type = ZIP_STORED
            item.external_attr = 0o100644 << 16
            body = f.read_bytes()
            if f.name == "BASELINE.md":
                repo = "https://github.com/Dotds/KLineAtlas/blob/2d2254dbb4a1fedf923e21b71972444a8707c09b/"
                body = f.read_text().replace("](../", "]("+repo).encode()
            z.writestr(item, body)
    return out.getvalue()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--pack", action="store_true")
    opt = parser.parse_args()
    result = collect()
    payload = json.dumps(result, ensure_ascii=False, indent=2).encode() + b"\n"
    put(ROOT/"backlog.json", payload, opt.check)
    if opt.pack:
        put(ROOT/BUNDLE, pack(), opt.check)
    for p in ROOT.rglob("*.md"):
        for url in re.findall(r"\]\(([^)\s]+)\)", p.read_text()):
            if not url.startswith(("https:", "http:", "#")):
                require((p.parent/url.split("#")[0]).is_file(), f"{p.name} missing {url}")
    print("OK", len(result["releases"]), "releases", len(result["baseline"]), "capabilities",
          len(result["isolation"]), "isolation cases",
          dict(Counter(t["priority"] for d in result["releases"] for t in d["tasks"])))


if __name__ == "__main__":
    main()
