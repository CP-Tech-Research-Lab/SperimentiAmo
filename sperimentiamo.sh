#!/usr/bin/env bash
# Starts everything SperimentiAmo needs on this machine (mockup: web app and mail agent side by side).
#   ~/sperimentiamo.sh          start (or restart) both
#   ~/sperimentiamo.sh stop     stop both
#   ~/sperimentiamo.sh status   show whether they are running
#   ~/sperimentiamo.sh logs     follow the logs
set -euo pipefail
APP="$HOME/SperimentiAmo"; AGENT="$HOME/sperimentiamo-agent"; DATA="$HOME/sperimentiamo-data"; PORT=8443
UNITS="sperimentiamo-web.service sperimentiamo-agent.service"
NODE_BIN="$(dirname "$(bash -lc 'source ~/.nvm/nvm.sh 2>/dev/null; command -v node')")"
IP=$(hostname -I | awk '{print $1}')

setup() {
  umask 077
  mkdir -p "$AGENT" "$DATA" "$HOME/.config/systemd/user"
  cp "$APP/agent/agent.py" "$AGENT/agent.py"
  [ -f "$AGENT/private_key.pem" ] || openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$AGENT/private_key.pem" 2>/dev/null
  if [ ! -f "$DATA/secrets.env" ]; then   # first run: create the secrets
    token=$(openssl rand -hex 32); admin=$(openssl rand -base64 18)
    printf 'PEPPER=%s\nAGENT_TOKEN=%s\nADMIN_PASSWORD=%s\nEMAIL_PUBLIC_KEY=%s\nPORT=%s\n' "$(openssl rand -hex 32)" "$token" "$admin" \
      "$(openssl pkey -in "$AGENT/private_key.pem" -pubout -outform DER | base64 -w0)" "$PORT" > "$DATA/secrets.env"
    printf 'SERVER_URL=https://127.0.0.1:%s\nAGENT_TOKEN=%s\nTLS_CA_FILE=%s\nMODE=dryrun\nPOLL_SECONDS=15\n' "$PORT" "$token" "$DATA/tls-cert.pem" > "$AGENT/config.env"
    echo "$admin" > "$HOME/sperimentiamo-admin-password.txt"
  fi
  if [ ! -f "$DATA/tls-cert.pem" ]; then  # self-signed certificate, valid for this machine's address
    openssl req -x509 -newkey rsa:2048 -nodes -days 825 -subj "/CN=SperimentiAmo mockup" \
      -addext "subjectAltName=IP:127.0.0.1,IP:$IP,DNS:localhost" -keyout "$DATA/tls-key.pem" -out "$DATA/tls-cert.pem" 2>/dev/null
  fi
  (cd "$APP" && PATH="$NODE_BIN:$PATH" npm install --silent --omit=dev)
  cat > "$HOME/.config/systemd/user/sperimentiamo-web.service" <<UNIT
[Unit]
Description=SperimentiAmo web app
After=network-online.target
[Service]
WorkingDirectory=$APP
Environment=PATH=$NODE_BIN:/usr/bin:/bin SPERIMENTIAMO_DATA=$DATA NODE_ENV=production
ExecStart=$NODE_BIN/node --disable-warning=ExperimentalWarning --import tsx src/server.ts
Restart=always
RestartSec=5
UMask=0077
[Install]
WantedBy=default.target
UNIT
  cp "$APP/agent/sperimentiamo-agent.service" "$HOME/.config/systemd/user/"
  systemctl --user daemon-reload
}

case "${1:-start}" in
  start)  setup; systemctl --user enable --quiet $UNITS; systemctl --user restart $UNITS
          echo "SperimentiAmo avviato:  https://$IP:$PORT   (admin: https://$IP:$PORT/admin)"
          echo "Password admin in ~/sperimentiamo-admin-password.txt. Il browser segnalerà un certificato non attendibile: è normale nel mockup." ;;
  stop)   systemctl --user disable --quiet --now $UNITS; echo "Fermato." ;;
  status) systemctl --user --no-pager status $UNITS | grep -E '●|Active:' ;;
  logs)   journalctl --user -f -u sperimentiamo-web -u sperimentiamo-agent ;;
  *)      echo "uso: $0 [start|stop|status|logs]"; exit 1 ;;
esac
