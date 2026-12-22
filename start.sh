#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"
if [ ! -x .afc-venv/bin/python ]; then
    python3 -m venv .afc-venv
fi
if ! cmp -s requirements.txt .afc-venv/installed.txt; then
    .afc-venv/bin/python -m pip install --disable-pip-version-check -q -r requirements.txt
    cp requirements.txt .afc-venv/installed.txt
fi
exec .afc-venv/bin/python app.py "$@"
