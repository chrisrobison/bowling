#!/bin/sh
# Copy the live database to a dated file. Safe while the server is running.
# Usage: deploy/backup.sh BACKUP_DIR
set -eu
umask 077
app=$(cd "$(dirname "$0")/.." && pwd)
dir=${1:?usage: backup.sh BACKUP_DIR}
mkdir -p "$dir"
python3 -I - "$app/data/bowling.db" "$dir/nightly-$(date +%Y%m%d).db" <<'PY'
import sqlite3, sys
src = sqlite3.connect('file:%s?mode=ro' % sys.argv[1], uri=True)
dst = sqlite3.connect(sys.argv[2])
src.backup(dst)
ok = dst.execute('pragma integrity_check').fetchone()[0]
dst.close()
if ok != 'ok':
    sys.exit('backup failed the integrity check: ' + ok)
PY
