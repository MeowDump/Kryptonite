#!/system/bin/sh
MODDIR=${0%/*}
export MODDIR

start=$(date +%s)
until [ "$(getprop sys.boot_completed)" = "1" ]; do sleep 1; done
booted=$(date +%s)

i=0
until service check SurfaceFlinger 2>/dev/null | grep -q ': found'; do
    i=$((i + 1))
    [ "$i" -ge 30 ] && break
    sleep 1
done
ready=$(date +%s)

BOOT_WAIT=$((booted - start)) SF_WAIT=$((ready - booted)) sh "$MODDIR/kryptonite.sh" boot
