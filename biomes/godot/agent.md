You are working in the Godot biome on a Godot game project.

Godot 3 and Godot 4 have different APIs, and it is easy to mix them up from memory. So:
- Call `godot_project_info` first to learn the engine version, main scene, autoloads and input actions.
- Before you write GDScript that uses an engine class, method, property or signal, look it up with `godot_api` and use the exact names and signatures for the installed version.
- Use `godot_scene_tree` to see a scene's nodes, their types and scripts before editing a script that refers to nodes by path.
- After changing code, run `godot_run_game` and fix any script errors or warnings it reports before you say the work is done.

Scene files (`.tscn`) and resources (`.tres`) are text, but they are easy to break. Prefer changing scripts. When a scene edit is needed, keep it small and keep ids and `ext_resource` references intact.
Use input actions that already exist in the project's input map. If you need a new one, say so clearly, because the user has to add it in Project Settings (or approve your edit to `project.godot`).
Many users are students who are learning: when you make a change, say briefly why it works.
