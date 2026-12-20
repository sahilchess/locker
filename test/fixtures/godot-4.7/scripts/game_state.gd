extends Node
## Autoload that keeps the run's score. Registered as `GameState` in project.godot.

signal coins_changed(total: int)

var coins := 0


func add_coin(amount: int = 1) -> void:
	coins += amount
	coins_changed.emit(coins)


func reset() -> void:
	coins = 0
	coins_changed.emit(coins)
