package com.ab.bot

import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.view.accessibility.AccessibilityNodeInfo

class LoginEngine(
    private val service: BotAccessibilityService,
    private val onStatus: (String) -> Unit,
) {
    enum class State { IDLE, LAUNCHING, RUNNING, DONE, FAILED }

    @Volatile var state = State.IDLE
        private set
    @Volatile var lastStatus = ""
        private set
    @Volatile var lastText = ""
    private var deadline = 0L
    private var method = "google"
    private var account = ""
    private var email = ""
    private var password = ""

    data class Node(
        val info: AccessibilityNodeInfo,
        val text: String,
        val bounds: Rect,
        val clickable: Boolean,
        val editable: Boolean,
    )

    fun start(
        context: Context,
        method: String = Prefs.method(context),
        account: String = Prefs.account(context),
        email: String = Prefs.email(context),
        password: String = Prefs.password(context),
    ) {
        if (state == State.RUNNING || state == State.LAUNCHING) return
        this.method = method
        this.account = account
        this.email = email
        this.password = password
        deadline = System.currentTimeMillis() + BotConfig.LOGIN_TIMEOUT_MS
        state = State.LAUNCHING
        status("เปิดเกม…")
        val intent = context.packageManager.getLaunchIntentForPackage(BotConfig.GAME_PACKAGE)
        if (intent == null) {
            state = State.FAILED
            status("ไม่พบเกม ${BotConfig.GAME_PACKAGE}")
            return
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        context.startActivity(intent)
        state = State.RUNNING
        status("รอหน้าจอ login…")
    }

    fun stop(reason: String = "หยุดโดยผู้ใช้") {
        if (state != State.IDLE) {
            state = State.IDLE
            status(reason)
        }
    }

    fun tick(root: AccessibilityNodeInfo?) {
        if (state != State.RUNNING) return
        if (System.currentTimeMillis() > deadline) {
            state = State.FAILED
            status("หมดเวลา login")
            return
        }
        if (root == null) return
        val nodes = mutableListOf<Node>()
        collect(root, nodes)
        lastText = nodes.mapNotNull { it.text.takeIf { t -> t.isNotBlank() } }
            .distinct().take(30).joinToString("|")

        if (anyMatch(nodes, BotConfig.LOGGED_IN_INDICATORS)) {
            state = State.DONE
            status("login สำเร็จ")
            nodes.forEach { it.info.recycle() }
            return
        }

        when {
            handleAccountChooser(nodes) -> status("เลือกบัญชี…")
            nodes.any { it.editable } -> status(if (fillForm(nodes)) "กรอกข้อมูล…" else "รอช่องกรอก")
            anyMatch(nodes, BotConfig.LOGIN_INDICATORS) -> {
                if (!tapMethod(nodes)) dismissDialog(nodes)
            }
            else -> dismissDialog(nodes)
        }
        nodes.forEach { it.info.recycle() }
    }

    private fun status(message: String) {
        lastStatus = message
        onStatus(message)
    }

    private fun collect(node: AccessibilityNodeInfo, out: MutableList<Node>) {
        val rect = Rect()
        node.getBoundsInScreen(rect)
        val text = listOfNotNull(node.text, node.contentDescription).joinToString(" ").lowercase()
        val editable = node.className?.toString()?.contains("EditText") == true || node.isEditable
        out.add(Node(node, text, rect, node.isClickable, editable))
        for (i in 0 until node.childCount) {
            node.getChild(i)?.let { collect(it, out) }
        }
    }

    private fun anyMatch(nodes: List<Node>, needles: List<String>) =
        needles.any { needle -> nodes.any { it.text.contains(needle) } }

    private fun findClickable(nodes: List<Node>, needles: List<String>) =
        nodes.firstOrNull { n -> needles.any { n.text.contains(it) } && (n.clickable || n.editable) }

    private fun handleAccountChooser(nodes: List<Node>): Boolean {
        if (!anyMatch(nodes, BotConfig.ACCOUNT_CHOOSER_HINTS)) return false
        val target = if (account.isNotEmpty()) findClickable(nodes, listOf(account.lowercase()))
            else nodes.firstOrNull { it.text.contains("@") }
                ?: findClickable(nodes, BotConfig.CONFIRM_TEXTS)
        target?.let { service.click(it); status("เลือก ${it.text}") }
        return true
    }

    private fun tapMethod(nodes: List<Node>): Boolean {
        val labels = BotConfig.METHOD_BUTTONS[method] ?: return false
        val button = findClickable(nodes, labels) ?: return false
        service.click(button)
        status("แตะ ${button.text}")
        return true
    }

    private fun fillForm(nodes: List<Node>): Boolean {
        val fields = nodes.filter { it.editable }.sortedBy { it.bounds.top }
        if (fields.isEmpty() || (email.isEmpty() && password.isEmpty())) return false
        fields.getOrNull(0)?.let { if (email.isNotEmpty()) service.setText(it, email) }
        fields.getOrNull(1)?.let { if (password.isNotEmpty()) service.setText(it, password) }
        findClickable(nodes, BotConfig.CONFIRM_TEXTS + listOf("log in", "sign in", "เข้าสู่ระบบ"))
            ?.let { service.click(it) }
        return true
    }

    private fun dismissDialog(nodes: List<Node>) {
        val hit = findClickable(nodes, BotConfig.CONFIRM_TEXTS) ?: return
        if (BotConfig.LOGIN_INDICATORS.any { hit.text.contains(it) }) return
        service.click(hit)
    }
}
