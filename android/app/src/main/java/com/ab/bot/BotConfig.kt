package com.ab.bot

object BotConfig {
    const val GAME_PACKAGE = "com.proximabeta.mf.uamo"
    const val POLL_MS = 1500L
    const val LOGIN_TIMEOUT_MS = 240_000L

    val LOGIN_INDICATORS = listOf(
        "log in", "login", "sign in", "เข้าสู่ระบบ", "ล็อกอิน",
        "facebook", "google", "guest", "level infinite pass"
    )

    val LOGGED_IN_INDICATORS = listOf(
        "lobby", "inventory", "storage", "market", "enter game",
        "tap to start", "start game", "เริ่มเกม", "แตะเพื่อเริ่ม"
    )

    val METHOD_BUTTONS = mapOf(
        "google" to listOf("google", "sign in with google"),
        "facebook" to listOf("facebook"),
        "guest" to listOf("guest", "play as guest"),
        "email" to listOf("email", "level infinite pass", "other", "more")
    )

    val ACCOUNT_CHOOSER_HINTS = listOf("choose an account", "เลือกบัญชี", "add account")

    val CONFIRM_TEXTS = listOf(
        "confirm", "ok", "allow", "accept", "agree", "continue",
        "next", "ยืนยัน", "ตกลง", "อนุญาต", "ดำเนินการต่อ", "ถัดไป"
    )
}
