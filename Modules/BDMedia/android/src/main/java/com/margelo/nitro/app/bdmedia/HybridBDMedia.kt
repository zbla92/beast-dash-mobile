package com.margelo.nitro.app.bdmedia

import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.margelo.nitro.core.ArrayBuffer
import com.margelo.nitro.core.Callback
import com.margelo.nitro.core.Promise
import com.margelo.nitro.core.callAndForget
import com.margelo.nitro.renderer.AndroidHost
import java.io.File
import java.util.UUID

class HybridBDMedia : HybridBDMediaSpec() {
  private val uploads = UploadRegistry()
  private val recorder = DictationRecorder()

  override fun pickPhotos(): Promise<Array<PickedFile>> = Promise.async {
    val uris = ActivityResults.launch(
      ActivityResultContracts.PickMultipleVisualMedia(10),
      PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo),
    )
    MediaFiles.keepAll(uris)
  }

  override fun takePhoto(): Promise<Array<PickedFile>> = Promise.async {
    val context = AndroidHost.context.applicationContext
    val photo = File(context.cacheDir, "bd-media/capture-${UUID.randomUUID()}.jpg")
    photo.parentFile?.mkdirs()
    val target = FileProvider.getUriForFile(context, "${context.packageName}.bdmedia", photo)
    try {
      if (ActivityResults.launch(ActivityResultContracts.TakePicture(), target)) {
        arrayOf(MediaFiles.keep(target, "photo.jpg"))
      } else {
        emptyArray()
      }
    } finally {
      photo.delete()
    }
  }

  override fun pickFiles(): Promise<Array<PickedFile>> = Promise.async {
    MediaFiles.keepAll(ActivityResults.launch(ActivityResultContracts.OpenMultipleDocuments(), arrayOf("*/*")))
  }

  override fun keepCopied(uri: String, name: String): Promise<PickedFile> = Promise.async {
    val copied = MediaFiles.file(uri)
    try {
      MediaFiles.keep(Uri.fromFile(copied), name)
    } finally {
      copied.parentFile?.deleteRecursively()
    }
  }

  override fun scanCode(): Promise<String?> = Promise.async { CodeScanner.scan() }

  override fun upload(
    id: String,
    uri: String,
    url: String,
    headers: Map<String, String>,
    onProgress: Callback<(sent: Double, total: Double) -> Unit>,
  ): Promise<UploadResult> {
    val upload = uploads.add(id)
    return Promise.parallel {
      try {
        upload.run(MediaFiles.file(uri), url, headers) { sent, total -> onProgress.callAndForget(sent, total) }
      } finally {
        uploads.remove(id)
      }
    }
  }

  override fun cancelUpload(id: String) {
    uploads.cancel(id)
  }

  override fun requestMicrophone(): Promise<Boolean> = Promise.async {
    val context = AndroidHost.context.applicationContext
    ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED ||
      ActivityResults.launch(ActivityResultContracts.RequestPermission(), Manifest.permission.RECORD_AUDIO)
  }

  override fun startRecording(onInterrupted: Callback<() -> Unit>): Promise<Unit> = Promise.parallel {
    recorder.start { onInterrupted.callAndForget() }
  }

  override fun stopRecording(): Promise<PickedFile?> = Promise.parallel { recorder.stop() }

  override fun level(): Double = recorder.level()

  override fun fileSize(uri: String): Double = MediaFiles.file(uri).length().toDouble()

  override fun discard(uri: String) {
    MediaFiles.discard(uri)
  }

  override fun renderIcon(data: ArrayBuffer, svg: Boolean, size: Double): Promise<ArrayBuffer> {
    val bytes = if (data.size in 1..IconRenderer.MAX_BYTES) data.toByteArray() else null
    return Promise.async {
      requireNotNull(bytes) { "The icon is empty or too large" }
      require(size >= 1 && size <= IconRenderer.MAX_SIDE) { "The icon size is not valid" }
      ArrayBuffer.copy(IconRenderer.png(bytes, svg, size.toInt()))
    }
  }

  override fun poster(url: String, headers: Map<String, String>, maxEdge: Double): Promise<VideoPoster> = Promise.parallel {
    val (jpeg, seconds) = VideoPosters.make(url, headers, maxEdge.toInt())
    VideoPoster(image = ArrayBuffer.copy(jpeg), seconds = seconds)
  }

  companion object : HybridBDMediaSpec.Companion {
    override fun constructor() = HybridBDMedia()
  }
}
