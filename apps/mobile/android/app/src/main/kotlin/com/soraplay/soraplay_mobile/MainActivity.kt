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
    private var videoPickerResult: MethodChannel.Result? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        flutterEngine.platformViewsController.registry.registerViewFactory(
            "soraplay/video",
            SoraVideoViewFactory(flutterEngine.dartExecutor.binaryMessenger)
        )
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "soraplay/video-picker")
            .setMethodCallHandler { call, result ->
                if (call.method == "pick") openVideoPicker(result) else result.notImplemented()
            }
    }

    private fun openVideoPicker(result: MethodChannel.Result) {
        if (videoPickerResult != null) {
            result.error("picker-open", "文件选择器已打开。", null)
            return
        }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "video/*"
        }
        videoPickerResult = result
        try {
            startActivityForResult(intent, PICK_VIDEO)
        } catch (_: ActivityNotFoundException) {
            videoPickerResult = null
            result.error("picker-unavailable", "此设备无法打开系统文件选择器。", null)
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != PICK_VIDEO) return
        val callback = videoPickerResult ?: return
        val uri = data?.data
        if (resultCode != Activity.RESULT_OK || uri == null) {
            videoPickerResult = null
            callback.success(null)
            return
        }
        Thread {
            try {
                val file = copySelectedVideo(uri)
                runOnUiThread {
                    videoPickerResult = null
                    callback.success(file)
                }
            } catch (error: Exception) {
                val message = if (error is InvalidVideo) error.message
                    else "暂时无法读取所选文件，请重新选择。"
                runOnUiThread {
                    videoPickerResult = null
                    callback.error("invalid-video", message, null)
                }
            }
        }.start()
    }

    private fun copySelectedVideo(uri: Uri): Map<String, String> {
        val filename = contentResolver.query(
            uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null
        )?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE)
            if (sizeIndex >= 0 && !cursor.isNull(sizeIndex) && cursor.getLong(sizeIndex) > MAX_UPLOAD) {
                throw InvalidVideo("视频不能超过 100 MiB。")
            }
            val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (nameIndex >= 0) cursor.getString(nameIndex) else null
        } ?: throw InvalidVideo("无法识别所选视频的文件名。")
        val extension = filename.substringAfterLast('.', "").lowercase()
        if (extension !in setOf("mp4", "webm")) {
            throw InvalidVideo("请选择 MP4 或 WebM 视频。")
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
                        if (length > MAX_UPLOAD) throw InvalidVideo("视频不能超过 100 MiB。")
                        output.write(buffer, 0, read)
                    }
                }
            }
            if (length < 12) throw InvalidVideo("视频文件为空或大小无效。")
            return mapOf("path" to temp.absolutePath, "name" to filename)
        } catch (error: Exception) {
            temp.delete()
            throw error
        }
    }

    private class InvalidVideo(message: String) : Exception(message)

    private companion object {
        const val PICK_VIDEO = 8201
        const val MAX_UPLOAD = 100L * 1024 * 1024
    }
}
