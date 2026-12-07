#!/bin/sh
set -e
cd "$(dirname "$0")"
python3 -m unittest -q tests.test_vocalfit
python3 -m tests.mutants
