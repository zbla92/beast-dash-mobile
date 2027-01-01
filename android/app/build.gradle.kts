import java.util.Properties

plugins {
  id("com.android.application")
  id("org.jetbrains.kotlin.android")
  id("com.margelo.nitroui")
}

val signing = Properties()
val signingFile = File(System.getProperty("user.home"), ".config/beast-dash-mobile/signing.properties")
if (signingFile.exists()) signingFile.reader(Charsets.UTF_8).use { signing.load(it) }

android {
  namespace = "com.milanblaz.beastdash"
  compileSdk = 36
  ndkVersion = "29.0.14206865"
  defaultConfig {
    applicationId = "com.milanblaz.beastdash"
    minSdk = 26
    targetSdk = 36
    versionCode = 27010109
    versionName = "0.3.0"
  }
  signingConfigs {
    if (signingFile.exists()) {
      create("upload") {
        storeFile = File(signing.getProperty("storeFile"))
        storePassword = signing.getProperty("storePassword")
        keyAlias = signing.getProperty("keyAlias")
        keyPassword = signing.getProperty("keyPassword")
      }
    }
  }
  buildTypes {
    getByName("release") {
      isMinifyEnabled = true
      isShrinkResources = true
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
      signingConfig = signingConfigs.findByName("upload")
    }
  }
}

dependencies {
  val runtime = project(":runtime")
  implementation(runtime)
  implementation("com.google.android.play:app-update:2.1.0")
}
