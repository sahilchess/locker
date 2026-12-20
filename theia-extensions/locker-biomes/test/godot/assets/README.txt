Real console output of Godot 4.7.2 (headless), captured by running deliberately broken
copies of test/fixtures/godot-4.7. Used by runOutput.test.ts. Line numbers refer to those
broken copies, not to the fixture as committed.

parse-error.stderr.txt        syntax error in scripts/player.gd
runtime-errors.std*.txt       push_warning/push_error/printerr, a missing node, a bad call, and
                              a null access in _process that repeats every frame
missing-resources.stderr.txt  autoload script and instanced scene that do not exist
nested-calls.stderr.txt       error three calls deep, then a failed assert
crash.stderr.txt              OS.crash(); native backtrace shortened by hand
