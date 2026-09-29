#!/bin/sh
# Shared 2-slot lock for headless-Chrome jobs on this machine: waits for a free slot, runs the command at lower
# priority, releases the slot when the command ends. Usage: tools/harness-lock.sh node tools/shoot.mjs --place Paris
slot=
while [ -z "$slot" ]; do
  find /tmp -maxdepth 1 -name 'ns-harness-slot-*' -mmin +45 -exec rm -rf {} + 2>/dev/null
  for s in 1 2; do mkdir /tmp/ns-harness-slot-$s 2>/dev/null && { slot=$s; break; }; done
  [ -z "$slot" ] && sleep 15
done
trap "rm -rf /tmp/ns-harness-slot-$slot" EXIT
nice -n 10 "$@"
