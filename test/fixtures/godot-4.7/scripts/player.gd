extends CharacterBody2D
## The player: runs left/right and can jump once while standing on the floor.

signal fell_out_of_level

## Top running speed in pixels per second.
@export var run_speed := 240.0
## How quickly the player reaches top speed, in pixels per second squared.
@export var acceleration := 1800.0
## How quickly the player stops when no direction is held.
@export var friction := 2200.0
## Launch speed of a jump. Negative because up is -Y in 2D.
@export var jump_speed := -470.0
## Falling below this Y coordinate counts as leaving the level.
@export var fall_limit_y := 900.0

@onready var body: Polygon2D = $Body


func _physics_process(delta: float) -> void:
	if not is_on_floor():
		velocity += get_gravity() * delta

	if Input.is_action_just_pressed("jump") and is_on_floor():
		velocity.y = jump_speed

	var direction := Input.get_axis("move_left", "move_right")
	if is_zero_approx(direction):
		velocity.x = move_toward(velocity.x, 0.0, friction * delta)
	else:
		velocity.x = move_toward(velocity.x, direction * run_speed, acceleration * delta)
		body.scale.x = signf(direction)

	move_and_slide()

	if global_position.y > fall_limit_y:
		fell_out_of_level.emit()
