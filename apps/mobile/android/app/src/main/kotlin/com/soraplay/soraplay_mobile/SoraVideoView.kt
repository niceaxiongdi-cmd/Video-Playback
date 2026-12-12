package com.soraplay.soraplay_mobile

import android.content.Context
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.net.Uri
import android.os.Build
import android.view.Surface
import android.view.TextureView
import android.view.View
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.StandardMessageCodec
import io.flutter.plugin.platform.PlatformView
import io.flutter.plugin.platform.PlatformViewFactory
import kotlin.math.min

internal class SoraVideoViewFactory(private val messenger: BinaryMessenger) :
    PlatformViewFactory(StandardMessageCodec.INSTANCE) {
    override fun create(context: Context, viewId: Int, args: Any?): PlatformView =
        SoraVideoView(context, messenger, viewId, args as? Map<*, *> ?: emptyMap<String, Any>())
}

private class SoraVideoView(
    private val context: Context,
    messenger: BinaryMessenger,
    viewId: Int,
    options: Map<*, *>,
) : PlatformView, TextureView.SurfaceTextureListener {
    private val player = MediaPlayer()
    private val picture = TextureView(context)
    private val channel = MethodChannel(messenger, "soraplay/video/$viewId")
    private val url = options["url"] as? String
    private val headers = mutableMapOf("android-allow-cross-domain-redirect" to "0").apply {
        (options["cookie"] as? String)?.let { put("Cookie", it) }
    }
    private var surface: Surface? = null
    private var opened = false
    private var ready = false
    private var failed = false
    private var hasFrame = false
    private var disposed = false
    private var completed = false
    private var playWhenReady = options["playing"] == true
    private val initialPosition = (options["position"] as? Int ?: 0).coerceAtLeast(0)

    init {
        picture.isOpaque = false
        picture.surfaceTextureListener = this
        player.setOnPreparedListener {
            ready = true
            fitPicture()
            if (surface != null) {
                seek(initialPosition)
                if (playWhenReady) player.start()
            }
        }
        player.setOnVideoSizeChangedListener { _, _, _ -> fitPicture() }
        player.setOnCompletionListener {
            completed = true
            playWhenReady = false
        }
        player.setOnErrorListener { _, _, _ ->
            failed = true
            ready = false
            true
        }
        channel.setMethodCallHandler { call, result ->
            when (call.method) {
                "status" -> result.success(mapOf(
                    "ready" to ready,
                    "failed" to failed,
                    "hasFrame" to hasFrame,
                    "playing" to (ready && player.isPlaying),
                    "position" to if (ready) player.currentPosition else 0,
                    "duration" to if (ready) player.duration.coerceAtLeast(0) else 0,
                ))
                "play" -> {
                    playWhenReady = true
                    if (ready && surface != null) {
                        if (completed) seek(0)
                        completed = false
                        player.start()
                    }
                    result.success(null)
                }
                "pause" -> {
                    playWhenReady = false
                    if (ready && player.isPlaying) player.pause()
                    result.success(null)
                }
                "seek" -> {
                    val requested = call.arguments as? Int
                    if (!ready || requested == null) {
                        result.error("seek", "Video is not ready to seek", null)
                    } else {
                        completed = false
                        seek(requested)
                        result.success(null)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }

    private fun seek(position: Int) {
        val target = position.coerceIn(0, player.duration.coerceAtLeast(0))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            player.seekTo(target.toLong(), MediaPlayer.SEEK_CLOSEST)
        } else {
            @Suppress("DEPRECATION")
            player.seekTo(target)
        }
    }

    private fun fitPicture() {
        val width = picture.width.toFloat()
        val height = picture.height.toFloat()
        val videoWidth = player.videoWidth
        val videoHeight = player.videoHeight
        if (width <= 0 || height <= 0 || videoWidth <= 0 || videoHeight <= 0) return
        val scale = min(width / videoWidth, height / videoHeight)
        picture.setTransform(Matrix().apply {
            setScale(videoWidth * scale / width, videoHeight * scale / height, width / 2, height / 2)
        })
    }

    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
        if (disposed || failed) return
        try {
            val target = Surface(texture)
            surface = target
            player.setSurface(target)
            if (!opened) {
                opened = true
                player.setDataSource(context, Uri.parse(requireNotNull(url)), headers)
                player.prepareAsync()
            } else if (ready) {
                seek(player.currentPosition)
                if (playWhenReady) player.start()
            }
        } catch (_: Exception) {
            failed = true
            ready = false
        }
    }

    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) {
        if (ready) fitPicture()
    }

    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) {
        if (ready) hasFrame = true
    }

    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
        if (!disposed && !failed) {
            if (ready && player.isPlaying) player.pause()
            player.setSurface(null)
        }
        hasFrame = false
        surface?.release()
        surface = null
        return true
    }

    override fun getView(): View = picture

    override fun dispose() {
        disposed = true
        channel.setMethodCallHandler(null)
        picture.surfaceTextureListener = null
        player.release()
        surface?.release()
        surface = null
    }
}
