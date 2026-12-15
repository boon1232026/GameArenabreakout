package com.ab.bot

import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.Spinner
import android.widget.TextView
import java.net.NetworkInterface

class MainActivity : Activity() {

    private val captureRequest = 42
    private val fileRequest = 43

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val method = findViewById<Spinner>(R.id.field_method)
        val account = findViewById<EditText>(R.id.field_account)
        val email = findViewById<EditText>(R.id.field_email)
        val password = findViewById<EditText>(R.id.field_password)

        val methods = resources.getStringArray(R.array.login_methods)
        method.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item, methods)
        method.setSelection(methods.indexOf(Prefs.method(this)).coerceAtLeast(0))
        account.setText(Prefs.account(this))
        email.setText(Prefs.email(this))
        password.setText(Prefs.password(this))

        findViewById<Button>(R.id.btn_save).setOnClickListener {
            Prefs.saveCredentials(
                this,
                methods[method.selectedItemPosition],
                account.text.toString(),
                email.text.toString(),
                password.text.toString()
            )
            refreshStatus()
        }

        findViewById<Button>(R.id.btn_accessibility).setOnClickListener {
            startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
        }

        findViewById<Button>(R.id.btn_overlay).setOnClickListener {
            startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
        }

        findViewById<Button>(R.id.btn_start_overlay).setOnClickListener {
            if (OverlayService.running) {
                stopService(Intent(this, OverlayService::class.java))
                refreshStatus()
            } else if (Settings.canDrawOverlays(this)) {
                startForegroundService(Intent(this, OverlayService::class.java))
                refreshStatus()
            } else {
                startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
            }
        }

        findViewById<Button>(R.id.btn_import).setOnClickListener {
            val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*")
            @Suppress("DEPRECATION")
            startActivityForResult(intent, fileRequest)
        }

        findViewById<Button>(R.id.btn_remote).setOnClickListener {
            if (ControlServer.running || CaptureService.running) {
                stopService(Intent(this, CaptureService::class.java))
                ControlServer.stop()
                toast("ปิด Remote แล้ว")
                refreshStatus()
                return@setOnClickListener
            }
            try {
                toast("กำลังขออนุญาตจับภาพหน้าจอ…")
                val manager = getSystemService(MediaProjectionManager::class.java)
                    ?: throw IllegalStateException("ไม่มี MediaProjection service")
                @Suppress("DEPRECATION")
                startActivityForResult(manager.createScreenCaptureIntent(), captureRequest)
            } catch (e: Exception) {
                toast("เปิดจับภาพไม่ได้ (${e.message}) — เริ่ม remote แบบไม่มีภาพ")
                ControlServer.start(this)
                refreshStatus()
            }
        }

        AccountQueue.load(this)
        refreshStatus()
    }

    @Deprecated("startActivityForResult")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == captureRequest) {
            if (resultCode == RESULT_OK && data != null) {
                val service = Intent(this, CaptureService::class.java)
                    .putExtra(CaptureService.EXTRA_CODE, resultCode)
                    .putExtra(CaptureService.EXTRA_DATA, data)
                startForegroundService(service)
                toast("Remote พร้อม — จับภาพได้แล้ว")
            } else {
                toast("ไม่อนุญาตจับภาพ — เปิด remote แบบไม่มีภาพ")
            }
            ControlServer.start(this)
            refreshStatus()
            return
        }
        if (requestCode == fileRequest && resultCode == RESULT_OK && data?.data != null) {
            importAccounts(data.data!!)
        }
    }

    private fun importAccounts(uri: Uri) {
        try {
            val text = contentResolver.openInputStream(uri)?.bufferedReader()?.readText() ?: return
            val imported = parseAccounts(text)
            if (imported == 0) {
                toast("ไม่พบบัญชีในไฟล์ (รูปแบบ: email,password ต่อบรรทัด)")
                return
            }
            toast("นำเข้า $imported บัญชี")
            refreshStatus()
        } catch (e: Exception) {
            toast("อ่านไฟล์ไม่สำเร็จ: ${e.message}")
        }
    }

    private fun parseAccounts(text: String): Int {
        var count = 0
        val trimmed = text.trim()
        if (trimmed.startsWith("[")) {
            val array = org.json.JSONArray(trimmed)
            for (i in 0 until array.length()) {
                val o = array.getJSONObject(i)
                val email = o.optString("email", o.optString("alias"))
                if (email.isNotEmpty()) {
                    AccountQueue.add(this, email, o.optString("password"), o.optString("account"))
                    count++
                }
            }
            return count
        }
        for (line in trimmed.lines()) {
            val parts = line.split(',', ';', '\t').map { it.trim() }
            if (parts.size >= 2 && parts[0].contains('@')) {
                AccountQueue.add(this, parts[0], parts[1])
                count++
            } else if (parts.isNotEmpty() && parts[0].contains('@')) {
                AccountQueue.add(this, parts[0], "")
                count++
            }
        }
        return count
    }

    private fun toast(message: String) =
        android.widget.Toast.makeText(this, message, android.widget.Toast.LENGTH_LONG).show()

    override fun onResume() {
        super.onResume()
        refreshStatus()
    }

    private fun localIp(): String {
        val nets = NetworkInterface.getNetworkInterfaces() ?: return "?"
        for (net in nets) {
            for (addr in net.inetAddresses) {
                if (!addr.isLoopbackAddress && addr.hostAddress?.contains(':') == false) {
                    return addr.hostAddress!!
                }
            }
        }
        return "?"
    }

    private fun refreshStatus() {
        setStatus(R.id.dot_accessibility, R.id.text_accessibility, accessibilityEnabled(), "Accessibility")
        setStatus(R.id.dot_overlay, R.id.text_overlay, Settings.canDrawOverlays(this), "Overlay")
        val remote = ControlServer.running
        setStatus(R.id.dot_remote, R.id.text_remote, remote, "Remote",
            if (remote) "Remote — http://${localIp()}:${ControlServer.port}" else null)
        findViewById<TextView>(R.id.text_queue).text = "คิวบัญชี: ${AccountQueue.size()}"
        findViewById<Button>(R.id.btn_start_overlay).text =
            if (OverlayService.running) "3 · ปิดปุ่มลอย" else "3 · เปิดปุ่มลอยครอบเกม"
        findViewById<Button>(R.id.btn_remote).text =
            if (remote) "4 · ปิด Remote" else "4 · เปิด Remote (จับภาพ + WiFi)"
    }

    private fun setStatus(dotId: Int, textId: Int, on: Boolean, label: String, override: String? = null) {
        findViewById<android.view.View>(dotId).setBackgroundResource(if (on) R.drawable.dot_on else R.drawable.dot_off)
        findViewById<TextView>(textId).text = override ?: "$label — ${if (on) "พร้อม" else "ยังไม่เปิด"}"
    }

    private fun accessibilityEnabled(): Boolean {
        val enabled = Settings.Secure.getString(contentResolver, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES) ?: return false
        val component = ComponentName(this, BotAccessibilityService::class.java).flattenToString()
        return enabled.contains(component, ignoreCase = true)
    }
}
