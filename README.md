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

The first start creates the key pair, the secrets, a self-signed certificate and the admin password
(`~/sperimentiamo-admin-password.txt`), and installs two systemd user services that restart on
failure and at boot. The web app listens on port 8443.

Everything that is not code lives outside this folder:

- `~/sperimentiamo-data/`: database (`sperimentiamo.db`), `secrets.env`, TLS certificate
- `~/sperimentiamo-agent/`: private key, address list (`emails.db`), `config.env`

The agent starts in `MODE=dryrun`: emails are written to `~/sperimentiamo-agent/outbox/` instead of
being sent. To send real email, fill the `SMTP_*` values in `~/sperimentiamo-agent/config.env`
(see `agent/config.example.env`), set `MODE=smtp` and restart.

## Backups

- **Database:** copied once a day to `~/sperimentiamo-data/backups/`, last 14 days kept. Set
  `BACKUP_DIR` (and `BACKUP_KEEP`) in `secrets.env` to write them to another disk: copies on the same
  disk do not protect against losing the machine. A deleted account stays in older copies until
  they expire.
- **Private key** (`~/sperimentiamo-agent/private_key.pem`): the one thing that cannot be recreated.
  Keep an offline copy. It is never included in the database backups.
- **Address list** (`~/sperimentiamo-agent/emails.db`): can be rebuilt from the web app's encrypted
  copies with `python3 agent.py --rebuild`, as long as the private key exists.

## Protection against automated sign-ups

Hidden field that only scripts fill, refusal of forms sent in under 3 seconds, at most 10 sign-ups
per hour per network address and 60 per hour overall (`SIGNUP_MAX_PER_HOUR`). Accounts that never
confirm their email and are never used are deleted after 14 days. Network addresses are only held
in memory, scrambled, and never written to disk.

The web app is a Node program (Hono, SQLite built into Node 22.13+). For production put it on its
own machine with a real hostname: replace `tls-cert.pem`/`tls-key.pem` with the real certificate, or
delete them and set `PUBLIC_URL=https://...` in `secrets.env` to run it behind a reverse proxy.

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
    8a. [freq] Stessa situazione | Prima valutazione
    8b. [freq] Stessa situazione | Seconda valutazione

    @score totale = sum(1-3, 5)
    @score media = mean(1, 2)
    @band totale 0-3 = Basso
    @band totale 4-8 = Alto

`@band` names ranges of a score; the admin overview counts people in each range. Participants never
see them. Consecutive items with the same text before ` | ` are shown together as one question with several
ratings (see `lsas.md`). Editing a questionnaire creates a new version; answers stay tied to the version they were given on.
Scores can only be sums or means, so instruments with algorithmic scoring (e.g. PSQI components)
can be collected but not scored here.

## Tests

    npm test          # questionnaire parser
    npm run typecheck

End-to-end: start a server on a throwaway data folder (`SPERIMENTIAMO_DATA=<dir> npm start`, with
`ADMIN_PASSWORD=localadmin` in its `secrets.env`), then
`node test/e2e.mjs http://127.0.0.1:<port> <dir with agent.py, private_key.pem, config.env>`.

## Demo data

`npm run demo` fills the database with fictitious participants (spread over the Circle U. universities),
questionnaire answers, experiments and bookings; `npm run demo -- --clear` removes them. Everything it
creates is marked `demo=1`, real records are not touched. It also creates one participant you can log in
with: code `DEMO2026`, password `sperimentiamo-demo`.

## Network of universities, maps, calendar

- Every participant and experiment belongs to a university (`HOME_UNIVERSITY` in `secrets.env`, default
  `pisa`). In-person experiments are local; online ones can be opened to the whole network. In this version
  the network is simulated inside one site.
- The admin landing page counts who matches a set of filters (university, in-person, score thresholds),
  per university and on a map. The map is drawn by the site itself (`public/europe.svg`, generated from
  Natural Earth public-domain outlines): no outside map service is contacted. The typeface (Inter, OFL) is
  bundled in `public/fonts`.
- An experiment's place links to Google Maps (a pasted link, or a search for the written address).
- Calendar: bookings stay on the site. Experimenters subscribe to a private `.ics` address per experiment
  (or one for all sessions) from Google Calendar; events carry the per-experiment code, never names.
  Participants get "add to Google Calendar" and `.ics` buttons for their own booking.
