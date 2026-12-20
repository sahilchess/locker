extends Node2D
## Level script: counts coins and puts the player back at the start after a fall.

@onready var player: CharacterBody2D = $Player
@onready var score_label: Label = $HUD/ScoreLabel
@onready var start_position: Vector2 = $Player.position


func _ready() -> void:
	GameState.reset()
	GameState.coins_changed.connect(_on_coins_changed)
	player.fell_out_of_level.connect(_on_player_fell_out_of_level)
	_on_coins_changed(GameState.coins)


func _on_coin_body_entered(body: Node2D) -> void:
	if body == player:
		GameState.add_coin()
		$Coin.queue_free()


func _on_coins_changed(total: int) -> void:
	score_label.text = "Coins: %d" % total


func _on_player_fell_out_of_level() -> void:
	player.velocity = Vector2.ZERO
	player.position = start_position
