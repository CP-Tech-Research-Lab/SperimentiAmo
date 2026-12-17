# SperimentiAmo

Registry of volunteers for experiments at the University of Pisa: participants sign up, fill
questionnaires over time, and get invited to online or in-person experiments they match.

## How privacy works

Two separate parts:

- **Web app** (`src/`): questionnaires, experiments, bookings, stored under a random participant
  number. It never sees an email address: the browser encrypts it (`public/crypto.js`) with a public
  key before sending, and the web app only stores the unreadable result.
- **Mail agent** (`agent/agent.py`): runs on a University machine and holds the private key. It is
  the only place where addresses can be read. It polls the web app over outbound HTTPS, decrypts,
  sends the emails and confirms. Nothing connects to it.

Participants log in with a personal code and a password. The code is stored only as a keyed hash.
Researchers see a code that is different in every experiment (`expId` in `src/lib.ts`), so exported
datasets cannot be joined. Emails are generic and never mention an experiment or a score.

If the agent's machine is off, emails wait in the web app's queue (`mail_jobs`) and go out when it
returns. Accounts work without waiting for the confirmation email.

## Running the mockup (both parts on one machine)

    ~/sperimentiamo.sh            # start or restart
    ~/sperimentiamo.sh status
    ~/sperimentiamo.sh logs
    ~/sperimentiamo.sh stop

The first start creates the key pair, the secrets (`.dev.vars`) and the admin password
(`~/sperimentiamo-admin-password.txt`), and installs two systemd user services that restart on
failure and at boot. The web app is served with a self-signed certificate on port 8443.

The agent starts in `MODE=dryrun`: emails are written to `~/sperimentiamo-agent/outbox/` instead of
being sent. To send real email, fill the `SMTP_*` values in `~/sperimentiamo-agent/config.env`
(see `agent/config.example.env`), set `MODE=smtp` and restart.

**Back up `~/sperimentiamo-agent/private_key.pem` offline.** If it is lost, every address is lost.

The web app is a Cloudflare Worker (Hono + D1) run locally with `wrangler dev`, so it can later be
deployed to Cloudflare or kept on a University server without code changes.

## Questionnaire format

Questionnaires are text files uploaded from the admin page (examples in `questionnaires/`):

    ---
    slug: esempio
    title: Questionario di esempio
    ---
    Istruzioni.

    @scale freq
    0 = Mai
    1 = Qualche volta

    @section Prima parte
    1. [freq] Domanda su scala
    2. [freq reverse] Punteggio invertito
    3. [number 0-24] Numero
    4. [time] Orario
    5. [choice] Scelta singola
       - 0 = No
       - 1 = Sì
    6. [multi optional] Scelta multipla
       - a = A
       - b = B
    7. [text optional] Testo libero

    @score totale = sum(1-3, 5)
    @score media = mean(1, 2)

Editing a questionnaire creates a new version; answers stay tied to the version they were given on.
Scores can only be sums or means, so instruments with algorithmic scoring (e.g. PSQI components)
can be collected but not scored here.

## Tests

    npm test                                       # questionnaire parser
    npx wrangler dev --port 8799                   # then, in another shell:
    node test/e2e.mjs http://127.0.0.1:8799 <dir with agent.py, private_key.pem, config.env>
