#!/bin/bash
set -euo pipefail
cd /home/ubuntu/formula-ai
source_dir=$(dirname "$(realpath "$0")")
target=/usr/local/lib/formula-release
state=/var/lib/formula-release
install -d -m 755 "$target" "$state" "$state/public"
install -d -m 700 "$state/backups"
install -m 755 "$source_dir/upgrade.sh" "$source_dir/poll-release.py" "$source_dir/web-bundle.sh" "$target/"
if ! cmp -s "$source_dir/compose.sh" deploy/compose.sh; then
  cp -n deploy/compose.sh "$state/compose.original.sh"
  install -m 755 "$source_dir/compose.sh" deploy/compose.sh
fi
sh deploy/compose.sh config --quiet
cat >/etc/systemd/system/formula-release.service <<EOF
[Unit]
Description=Check approved Formula AI releases
After=docker.service network-online.target
[Service]
Type=oneshot
ExecStart=/usr/bin/python3 $target/poll-release.py
TimeoutStartSec=40min
EOF
cat >/etc/systemd/system/formula-release.timer <<EOF
[Unit]
Description=Poll Formula AI release requests
[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min
AccuracySec=10s
[Install]
WantedBy=timers.target
EOF
install -d /etc/systemd/journald.conf.d
printf '[Journal]\nSystemMaxUse=500M\n' >/etc/systemd/journald.conf.d/80-formula-retention.conf
systemctl restart systemd-journald
systemctl daemon-reload
systemctl enable --now formula-release.timer
systemctl start formula-release.service
