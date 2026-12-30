"""Isolated KlineAtlas SMTP helper. One input event, one configured recipient."""

from contextlib import suppress
from pathlib import Path
from datetime import datetime, timedelta, timezone
from email import policy
from email.message import EmailMessage
from email.utils import format_datetime
import hashlib
import json
import os
import re
import smtplib
import ssl
import stat
import sys

BEIJING = timezone(timedelta(hours=8))
TIMEOUT = 10


def unique_fields(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError
    return fields


def read_object(stream, limit, fields):
    data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError
    obj = json.loads(data.decode("utf-8"), object_pairs_hook=unique_fields)
    if not isinstance(obj, dict) or obj.keys() != fields:
        raise ValueError
    return obj


def valid_domain(value):
    return (isinstance(value, str) and len(value) <= 253 and
            all(re.fullmatch(r"[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?", part)
                for part in value.split(".")))


def valid_address(value):
    # Accept a single bare ASCII mailbox. SMTPUTF8 and address lists are unsupported.
    if not isinstance(value, str) or len(value) > 254 or value.count("@") != 1 or "=?" in value:
        return False
    local, domain = value.split("@")
    return (len(local) <= 64 and valid_domain(domain) and
            all(re.fullmatch(r"[A-Za-z0-9!#$%&'*+/=?^_{}|~-]+", part)
                for part in local.split(".")))


def private_file(path):
    """Walk each component without following links, then validate the open descriptor."""
    path = Path(path)
    if not path.is_absolute() or ".." in path.parts or not path.name:
        raise ValueError
    flags = os.O_RDONLY | os.O_NOFOLLOW
    directory = os.open("/", flags | os.O_DIRECTORY)
    try:
        for part in path.parts[1:-1]:
            child = os.open(part, flags | os.O_DIRECTORY, dir_fd=directory)
            os.close(directory)
            directory = child
        fd = os.open(path.name, flags | os.O_NONBLOCK, dir_fd=directory)
    finally:
        os.close(directory)
    try:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid()
                or stat.S_IMODE(info.st_mode) not in (0o400, 0o600) or info.st_nlink != 1):
            raise ValueError
        return os.fdopen(fd, "rb")
    except Exception:
        os.close(fd)
        raise


def load_config():
    directory = os.environ.get("ATLAS_CONFIG_DIR") or os.path.expanduser("~/.config/klineatlas")
    with private_file(Path(directory) / "mail.json") as stream:
        config = read_object(stream, 16384, {
            "host", "port", "mode", "user", "password", "sender", "recipient",
        })
    if (not valid_domain(config["host"]) or type(config["port"]) is not int
            or not 1 <= config["port"] <= 65535 or config["mode"] not in ("ssl", "starttls")
            or not valid_address(config["sender"]) or not valid_address(config["recipient"])):
        raise ValueError
    for credential in (config["user"], config["password"]):
        if not (isinstance(credential, str) and credential.strip()
                and credential.isascii() and credential.isprintable()):
            raise ValueError
    pin = os.environ.get("ATLAS_PIN")
    if pin:
        with private_file(pin) as pinned:
            raw = pinned.read(257)
            if len(raw) > 256 or raw.decode("ascii").strip() != config["recipient"]:
                raise ValueError
    return config


def message_bytes(config):
    event = read_object(sys.stdin.buffer, 256 * 1024, {"key", "title", "body", "at"})
    if any(not isinstance(event[k], str) or not event[k].strip() for k in ("key", "title", "body")):
        raise ValueError
    # Some email policies decode RFC 2047 encoded words before serializing headers.
    # Require plain text so encoded line breaks cannot become extra headers.
    if (type(event["at"]) is not int or event["at"] < 0 or "=?" in event["title"]
            or re.search(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]", event["title"])):
        raise ValueError
    when = datetime.fromtimestamp(event["at"] // 1000, BEIJING)
    digest = hashlib.sha256(event["key"].encode("utf-8")).hexdigest()
    msg = EmailMessage(policy=policy.SMTP)
    msg["From"] = config["sender"]
    msg["To"] = config["recipient"]
    msg["Date"] = format_datetime(when)
    msg["Message-ID"] = f"<{digest}@klineatlas.invalid>"
    msg["Subject"] = event["title"]
    msg.set_content(f'{event["body"]}\n\n北京时间 {when:%Y-%m-%d %H:%M:%S}',
                    charset="utf-8", cte="base64")
    return msg.as_bytes()


def failure(code):
    return {"ok": False, "code": code, "retry": code == "TEMPORARY"}


def smtp_failure(status, code):
    return failure("TEMPORARY" if 400 <= status < 500 else code)


def deliver(config, payload):
    smtp = None
    stage = "TLS"
    data_started = False
    try:
        context = ssl.create_default_context()
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        if config["mode"] == "ssl":
            smtp = smtplib.SMTP_SSL(config["host"], config["port"], timeout=TIMEOUT, context=context)
        else:
            smtp = smtplib.SMTP(config["host"], config["port"], timeout=TIMEOUT)
            smtp.starttls(context=context)
        stage = "AUTH"
        code, _ = smtp.login(config["user"], config["password"])
        if code != 235:
            return smtp_failure(code, stage)

        # Split the envelope from DATA so a missing acknowledgement cannot trigger a retry.
        stage = "REJECTED"
        code, _ = smtp.mail(config["sender"])
        if code != 250:
            return smtp_failure(code, stage)
        code, _ = smtp.rcpt(config["recipient"])
        if code not in (250, 251):
            return smtp_failure(code, stage)
        data_started = True
        code, _ = smtp.data(payload)
        if code != 250:
            return smtp_failure(code, stage if 500 <= code < 600 else "UNKNOWN")
        # A failed QUIT after final acceptance must not cause a duplicate delivery.
        with suppress(Exception):
            smtp.quit()
        return {"ok": True}
    except smtplib.SMTPResponseException as exc:
        return smtp_failure(exc.smtp_code, stage)
    except ssl.SSLError:
        return failure("UNKNOWN" if data_started else "TLS")
    except smtplib.SMTPServerDisconnected:
        return failure("UNKNOWN" if data_started else "TEMPORARY")
    except smtplib.SMTPException:
        return failure(stage)
    except OSError:
        return failure("UNKNOWN" if data_started else "TEMPORARY")
    finally:
        if smtp is not None:
            with suppress(Exception):
                smtp.close()


def main(args):
    if args and args != ["--check"]:
        return failure("INPUT")
    try:
        config = load_config()
    except Exception:
        return failure("CONFIG")
    if args == ["--check"]:
        return {"ok": True}
    try:
        payload = message_bytes(config)
    except Exception:
        return failure("INPUT")
    try:
        return deliver(config, payload)
    except Exception:
        return failure("UNKNOWN")


if __name__ == "__main__":
    result = main(sys.argv[1:])
    print(json.dumps(result, separators=(",", ":")))
    sys.exit(0 if result["ok"] else 1)
