package com.soraplay.soraplay_mobile

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import java.io.File
import java.io.IOException

class MainActivity : FlutterActivity() {
    private var cinema: CinemaAudio? = null
    private val chat by lazy { ChatMedia(this) }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, grants: IntArray) {
        super.onRequestPermissionsResult(code, permissions, grants)
        chat.permissions(code)
    }

    override fun onStop() {
        chat.stop()
        super.onStop()
    }

    private var pendingPicker: MethodChannel.Result? = null
    private val players = mutableMapOf<Long, SoraVideoView>()

    override fun cleanUpFlutterEngine(flutterEngine: FlutterEngine) {
        cinema?.close()
        chat.close()
        players.values.forEach { it.dispose() }
        players.clear()
        super.cleanUpFlutterEngine(flutterEngine)
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        val messenger = flutterEngine.dartExecutor.binaryMessenger
        cinema = CinemaAudio(this, MethodChannel(messenger,"soraplay/cinema"))
        MethodChannel(messenger, "soraplay/chat").setMethodCallHandler(chat)
        MethodChannel(messenger, "soraplay/video").setMethodCallHandler { call, result ->
            when (call.method) {
                "create" -> {
                    val texture = flutterEngine.renderer.createSurfaceTexture()
                    players[texture.id()] = SoraVideoView(
                        this, messenger, texture, call.arguments as Map<*, *>
                    )
                    result.success(texture.id())
                }
                "dispose" -> {
                    players.remove((call.arguments as Number).toLong())?.dispose()
                    result.success(null)
                }
                else -> result.notImplemented()
            }
        }
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "soraplay/video-picker")
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "pick" -> openFilePicker(result, PICK_VIDEO, "video/*")
                    "pickCover" -> openFilePicker(result, PICK_COVER, "image/*")
                    else -> result.notImplemented()
                }
            }
    }

    private fun openFilePicker(result: MethodChannel.Result, requestCode: Int, mimeType: String) {
        if (pendingPicker != null) {
            result.error("picker-open", "文件选择器已打开。", null)
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeType
        }
        pendingPicker = result
        try {
            startActivityForResult(intent, requestCode)
        } catch (_: ActivityNotFoundException) {
            pendingPicker = null
            result.error("picker-unavailable", "此设备无法打开系统文件选择器。", null)
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_VIDEO && requestCode != PICK_COVER) return
        val callback = pendingPicker ?: return
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            pendingPicker = null
            callback.success(null)
            return
        }
        Thread {
            try {
                val file = copySelectedFile(uri, isCover = requestCode == PICK_COVER)
                runOnUiThread {
                    pendingPicker = null
                    callback.success(file)
                }
            } catch (error: Exception) {
                val message = if (error is InvalidSelection) error.message
                    else "暂时无法读取所选文件，请重新选择。"
                runOnUiThread {
                    pendingPicker = null
                    callback.error("invalid-selection", message, null)
                }
            }
        }.start()
    }

    private fun copySelectedFile(uri: Uri, isCover: Boolean): Map<String, String> {
        val limitMiB = if (isCover) 10 else 100
        val limit = limitMiB * 1024L * 1024
        val sizeError = if (isCover) "封面不能超过 10 MiB。" else "视频不能超过 100 MiB。"
        val filename = contentResolver.query(
            uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null
        )?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
            if (sizeIndex >= 0 && !cursor.isNull(sizeIndex) && cursor.getLong(sizeIndex) > limit) {
                throw InvalidSelection(sizeError)
            }
            val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (nameIndex >= 0) cursor.getString(nameIndex) else null
        } ?: throw InvalidSelection("无法识别所选文件的文件名。")
        val extension = filename.substringAfterLast('.', "").lowercase()
        if (isCover && extension !in setOf("jpg", "jpeg", "png", "webp")) {
            throw InvalidSelection("请选择 JPG、PNG 或 WebP 封面。")
        }
        if (!isCover && extension !in setOf("mp4", "webm")) {
            throw InvalidSelection("请选择 MP4 或 WebM 视频。")
        }
        val temp = File.createTempFile("soraplay-upload-", ".$extension", cacheDir)
        try {
            val input = contentResolver.openInputStream(uri) ?: throw IOException("File unavailable")
            val buffer = ByteArray(64 * 1024)
            var length = 0L
            input.use { source ->
                temp.outputStream().use { output ->
                    while (true) {
                        val read = source.read(buffer)
                        if (read < 0) break
                        length += read
                        if (length > limit) throw InvalidSelection(sizeError)
                        output.write(buffer, 0, read)
                    }
                }
            }
            if (length < 12) throw InvalidSelection("文件为空或大小无效。")
            return mapOf("path" to temp.absolutePath, "name" to filename)
        } catch (error: Exception) {
            temp.delete()
            throw error
        }
    }

    private class InvalidSelection(message: String) : Exception(message)

    private companion object {
        const val PICK_VIDEO = 8201
        const val PICK_COVER = 8202
    }
}
