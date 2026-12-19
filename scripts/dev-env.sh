#!/bin/bash
# Source this before `yarn install` on a machine without the X11/libsecret dev packages.
# It points the compiler at headers extracted (without sudo) into ~/.cache/locker-sysroot.
# On a normal setup just run: sudo apt install libx11-dev libxkbfile-dev libsecret-1-dev
R="$HOME/.cache/locker-sysroot/root"
if [ -d "$R" ]; then
  export CPATH="$R/usr/include:$R/usr/include/x86_64-linux-gnu:$R/usr/include/glib-2.0:$R/usr/lib/x86_64-linux-gnu/glib-2.0/include:$R/usr/include/libsecret-1${CPATH:+:$CPATH}"
  export LIBRARY_PATH="$R/usr/lib/x86_64-linux-gnu${LIBRARY_PATH:+:$LIBRARY_PATH}"
  export PKG_CONFIG_PATH="$R/usr/lib/x86_64-linux-gnu/pkgconfig:$R/usr/share/pkgconfig${PKG_CONFIG_PATH:+:$PKG_CONFIG_PATH}"
  export PKG_CONFIG_SYSROOT_DIR=""
fi
