#!/usr/bin/env python3
"""SperimentiAmo mail agent.

Runs on the University machine. It is the only place where email addresses can be read.
It only makes outbound HTTPS calls to the web app: it asks for queued work, decrypts
addresses with the private key, sends the emails and confirms. Nothing connects to it.

If this machine is off or offline, work simply waits in the web app's queue. A job is
confirmed only after its email was really handed to the SMTP server, and every handled
job is remembered locally, so a crash or a lost connection never loses or doubles an email.
"""
import base64, json, os, re, signal, smtplib, sqlite3, ssl, sys, time, urllib.error, urllib.request
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from pathlib import Path

from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

HOME = Path(os.environ.get("AGENT_HOME", Path(__file__).resolve().parent))


def load_config():
    cfg = {}
    for line in (HOME / "config.env").read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            cfg[k.strip()] = v.strip()
    return cfg


CFG = load_config()
SERVER = CFG["SERVER_URL"].rstrip("/")
MODE = CFG.get("MODE", "dryrun")  # smtp | dryrun
POLL = int(CFG.get("POLL_SECONDS", "30"))
# TLS_CA_FILE: trust exactly this certificate (used while the web app has a self-signed one)
TLS = ssl.create_default_context(cafile=CFG.get("TLS_CA_FILE") or None)
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
DUPLICATE_BODY = (
    "Ciao,\n\nqualcuno ha provato a creare un nuovo account SperimentiAmo con questo indirizzo, "
    "ma esiste già un account collegato. Il nuovo account è stato disattivato.\n"
    "Se hai dimenticato il codice o la password, usa \"Non riesco ad accedere\" sul sito: " + SERVER + "/forgot\n"
)

PRIVATE_KEY = serialization.load_pem_private_key((HOME / "private_key.pem").read_bytes(), password=None)
db = sqlite3.connect(HOME / "emails.db", isolation_level=None)
db.execute("PRAGMA journal_mode=WAL")
db.execute("CREATE TABLE IF NOT EXISTS emails (pid INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, updated INTEGER NOT NULL)")
db.execute("CREATE TABLE IF NOT EXISTS processed (job_id INTEGER PRIMARY KEY, result TEXT NOT NULL, at INTEGER NOT NULL)")


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def api(method, path, body=None):
    req = urllib.request.Request(
        SERVER + path, method=method, data=json.dumps(body).encode() if body is not None else None,
        headers={"Authorization": "Bearer " + CFG["AGENT_TOKEN"], "Content-Type": "application/json", "User-Agent": "sperimentiamo-agent"})
    with urllib.request.urlopen(req, timeout=30, context=TLS) as r:
        return json.loads(r.read())


def decrypt(blob):
    pt = PRIVATE_KEY.decrypt(base64.b64decode(blob), padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
    email = pt.decode("utf-8").strip().lower()
    if not EMAIL_RE.match(email) or len(email) > 254 or "\n" in email or "\r" in email:
        raise ValueError("not an email")
    return email


def send(to, subject, body):
    msg = EmailMessage()
    msg["From"] = CFG.get("SMTP_FROM", "SperimentiAmo <noreply@example.org>")
    msg["To"] = to
    msg["Subject"] = subject.replace("\n", " ").replace("\r", " ")
    msg["Date"] = formatdate(localtime=True)
    msg["Message-ID"] = make_msgid(domain=CFG.get("SMTP_DOMAIN", "sperimentiamo.local"))
    msg.set_content(body)
    if MODE != "smtp":
        out = HOME / "outbox"
        out.mkdir(exist_ok=True)
        os.chmod(out, 0o700)
        (out / f"{time.time_ns()}.eml").write_bytes(bytes(msg))
        return
    host, port = CFG["SMTP_HOST"], int(CFG.get("SMTP_PORT", "587"))
    ctx = ssl.create_default_context()
    with (smtplib.SMTP_SSL(host, port, timeout=30, context=ctx) if port == 465 else smtplib.SMTP(host, port, timeout=30)) as s:
        if port != 465:
            s.starttls(context=ctx)
        if CFG.get("SMTP_USER"):
            s.login(CFG["SMTP_USER"], CFG["SMTP_PASS"])
        s.send_message(msg)


def handle(job):
    """Returns the result to report. Raises on temporary problems (the job is then retried later)."""
    kind, pid = job["kind"], job.get("pid")
    if kind in ("register", "change_email"):
        try:
            email = decrypt(job["blob"])
        except Exception:
            return {"status": "bad_blob"}
        other = db.execute("SELECT pid FROM emails WHERE email=? AND pid!=?", (email, pid)).fetchone()
        if other:
            if kind == "register":
                send(email, "SperimentiAmo – account già esistente", DUPLICATE_BODY)
            return {"status": "duplicate"}
        send(email, job["subject"], job["body"])
        db.execute("INSERT INTO emails(pid,email,updated) VALUES(?,?,?) ON CONFLICT(pid) DO UPDATE SET email=excluded.email, updated=excluded.updated", (pid, email, int(time.time())))
        return {"status": "sent"}
    if kind == "mail":
        row = db.execute("SELECT email FROM emails WHERE pid=?", (pid,)).fetchone()
        if not row:
            return {"status": "no_email"}
        send(row[0], job["subject"], job["body"])
        return {"status": "sent"}
    if kind == "recover":
        try:
            email = decrypt(job["blob"])
        except Exception:
            return {"status": "bad_blob"}
        row = db.execute("SELECT pid FROM emails WHERE email=?", (email,)).fetchone()
        if not row:
            return {"status": "unknown"}
        try:
            m = api("POST", "/agent/recover", {"job_id": job["id"], "pid": row[0]})
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return {"status": "unknown"}
            raise
        send(email, m["subject"], m["body"])
        return {"status": "sent"}
    if kind == "delete":
        db.execute("DELETE FROM emails WHERE pid=?", (pid,))
        return {"status": "deleted"}
    return {"status": "unknown_kind"}


def cycle():
    jobs = api("GET", "/agent/jobs")["jobs"]
    for job in jobs:
        done = db.execute("SELECT result FROM processed WHERE job_id=?", (job["id"],)).fetchone()
        if done:
            result = json.loads(done[0])  # already handled, only the confirmation was lost
        else:
            try:
                result = handle(job)
            except Exception as e:  # temporary (SMTP down, network): leave it queued
                log(f"job {job['id']} ({job['kind']}) postponed: {type(e).__name__}: {e}")
                continue
            db.execute("INSERT OR REPLACE INTO processed(job_id,result,at) VALUES(?,?,?)", (job["id"], json.dumps(result), int(time.time())))
            log(f"job {job['id']} ({job['kind']}): {result['status']}")
        api("POST", "/agent/ack", {"id": job["id"], "result": result})
    return len(jobs)


def rebuild():
    """Recreate the address list from the encrypted copies held by the web app. Needs only the private key."""
    after, n = 0, 0
    while True:
        rows = api("GET", f"/agent/blobs?after={after}")["rows"]
        if not rows:
            break
        for r in rows:
            after = r["pid"]
            try:
                db.execute("INSERT OR IGNORE INTO emails(pid,email,updated) VALUES(?,?,?)", (r["pid"], decrypt(r["blob"]), int(time.time())))
                n += 1
            except Exception:
                pass
    log(f"rebuild done: {n} addresses read, {db.execute('SELECT COUNT(*) FROM emails').fetchone()[0]} in the list")


def main():
    if "--rebuild" in sys.argv:
        return rebuild()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    log(f"agent started, server={SERVER}, mode={MODE}, known addresses={db.execute('SELECT COUNT(*) FROM emails').fetchone()[0]}")
    once, delay, was_down = "--once" in sys.argv, POLL, False
    while True:
        try:
            n = cycle()
            if was_down:
                log("connection restored")
            delay, was_down = (1 if n >= 25 else POLL), False
        except Exception as e:
            if not was_down:
                log(f"server unreachable, will keep retrying: {type(e).__name__}: {e}")
            delay, was_down = min(max(delay, POLL) * 2, 300), True
        if once:
            return
        time.sleep(delay)


if __name__ == "__main__":
    main()
