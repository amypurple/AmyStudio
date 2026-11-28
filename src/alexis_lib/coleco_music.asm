; -----------------------------------------------------------------------------
; ALEXIS native ColecoVision music helpers
; Adapted from lib4ksa/music.s for music-table playback.
; -----------------------------------------------------------------------------

; Set the current music table pointer. Input: HL = song table.
AMY_NEXT_SONG:
    ld (AMY_MUSIC_POINTER),hl
    ret

; Start a music-table song immediately. Input: HL = song table.
AMY_PLAY_SONG:
    ld (AMY_MUSIC_POINTER),hl
    jp AMY_TRIGGER_SOUNDS

; Called every frame from NMI when music runtime is enabled.
AMY_UPDATE_MUSIC:
    ld hl,(AMY_MUSIC_COUNTER)
    ld a,h
    or l
    jp z,AMY_TRIGGER_SOUNDS
    dec hl
    ld (AMY_MUSIC_COUNTER),hl
    ret

AMY_TRIGGER_SOUNDS:
    ld hl,(AMY_MUSIC_POINTER)
    ld e,(hl)
    inc hl
    ld d,(hl)
    ld a,d
    or e
    ret z
AMY_TRIGGER_SOUNDS_NOT_END:
    bit 7,d
    jr z,AMY_TRIGGER_SOUNDS_DURATION
    ex de,hl
    ld (AMY_MUSIC_POINTER),hl
    jr AMY_TRIGGER_SOUNDS
AMY_TRIGGER_SOUNDS_DURATION:
    dec de
    ld (AMY_MUSIC_COUNTER),de
    push hl
    call AMY_STOP_SONG_AREAS
    pop hl
    inc hl
    ld a,(hl)
    rlca
    rlca
    and $03
    inc a
    ld b,a
AMY_TRIGGER_SOUNDS_LOOP:
    ld a,(hl)
    inc hl
    and $3F
    push bc
    push hl
    ld b,a
    call AMY_PLAY_SOUND
    pop hl
    pop bc
    djnz AMY_TRIGGER_SOUNDS_LOOP
    ld (AMY_MUSIC_POINTER),hl
    jp $0295

; Stop music-table playback and clear the reserved first 4 sound areas.
AMY_STOP_SONG:
    ld hl,AMY_NO_MUSIC_TRACK
    ld (AMY_MUSIC_POINTER),hl
    call AMY_STOP_SONG_AREAS
    jp $0295

AMY_STOP_SONG_AREAS:
    ld b,$04
    ld de,$000A
    ld hl,$702B
AMY_STOP_SONG_AREAS_LOOP:
    ld (hl),$FF
    add hl,de
    djnz AMY_STOP_SONG_AREAS_LOOP
    ret
