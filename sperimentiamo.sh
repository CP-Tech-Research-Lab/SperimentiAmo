#!/usr/bin/env bash
# Starts everything SperimentiAmo needs on this machine (mockup: web app and mail agent side by side).
#   ~/sperimentiamo.sh          start (or restart) both
#   ~/sperimentiamo.sh stop     stop both
#   ~/sperimentiamo.sh status   show whether they are running
#   ~/sperimentiamo.sh logs     follow the logs
set -euo pipefail
APP="$HOME/SperimentiAmo"; AGENT="$HOME/sperimentiamo-agent"; PORT=8443
UNITS="sperimentiamo-web.service sperimentiamo-agent.service"
NODE_BIN="$(dirname "$(bash -lc 'source ~/.nvm/nvm.sh 2>/dev/null; command -v node')")"

setup() {
  umask 077
  mkdir -p "$AGENT" "$HOME/.config/systemd/user"
  cp "$APP/agent/agent.py" "$AGENT/agent.py"
  [ -f "$AGENT/private_key.pem" ] || openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$AGENT/private_key.pem" 2>/dev/null
  if [ ! -f "$APP/.dev.vars" ]; then   # first run: create the secrets
    token=$(openssl rand -hex 32); admin=$(openssl rand -base64 18)
    printf 'PEPPER=%s\nAGENT_TOKEN=%s\nADMIN_PASSWORD=%s\nEMAIL_PUBLIC_KEY=%s\n' "$(openssl rand -hex 32)" "$token" "$admin" \
      "$(openssl pkey -in "$AGENT/private_key.pem" -pubout -outform DER | base64 -w0)" > "$APP/.dev.vars"
    printf 'SERVER_URL=https://127.0.0.1:%s\nAGENT_TOKEN=%s\nTLS_VERIFY=0\nMODE=dryrun\nPOLL_SECONDS=15\n' "$PORT" "$token" > "$AGENT/config.env"
    echo "$admin" > "$HOME/sperimentiamo-admin-password.txt"
  fi
  sed -i "s#^SERVER_URL=.*#SERVER_URL=https://127.0.0.1:$PORT#" "$AGENT/config.env"
  (cd "$APP" && PATH="$NODE_BIN:$PATH" && { [ -d node_modules ] || npm install --silent; } && WRANGLER_SEND_METRICS=false npx wrangler d1 execute sperimentiamo --local --file=schema.sql >/dev/null)
  cat > "$HOME/.config/systemd/user/sperimentiamo-web.service" <<UNIT
[Unit]
Description=SperimentiAmo web app (mockup)
After=network-online.target
[Service]
WorkingDirectory=$APP
Environment=PATH=$NODE_BIN:/usr/bin:/bin WRANGLER_SEND_METRICS=false CI=1
ExecStart=$NODE_BIN/npx wrangler dev --ip 0.0.0.0 --port $PORT --local-protocol https
Restart=always
RestartSec=5
[Install]
WantedBy=default.target
UNIT
  cp "$APP/agent/sperimentiamo-agent.service" "$HOME/.config/systemd/user/"
  systemctl --user daemon-reload
}

case "${1:-start}" in
  start)  setup; systemctl --user enable --quiet $UNITS; systemctl --user restart $UNITS
          ip=$(hostname -I | awk '{print $1}')
          echo "SperimentiAmo avviato:  https://$ip:$PORT   (admin: https://$ip:$PORT/admin)"
          echo "Password admin in ~/sperimentiamo-admin-password.txt. Il browser segnalerà un certificato non attendibile: è normale nel mockup." ;;
  stop)   systemctl --user disable --quiet --now $UNITS; echo "Fermato." ;;
  status) systemctl --user --no-pager status $UNITS | grep -E '●|Active:' ;;
  logs)   journalctl --user -f -u sperimentiamo-web -u sperimentiamo-agent ;;
  *)      echo "uso: $0 [start|stop|status|logs]"; exit 1 ;;
esac
