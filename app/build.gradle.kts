import java.security.MessageDigest
import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// La URL de la lista NO está en el código: se lee del secret PLAYLIST_URL (GitHub Actions)
// o de -PPLAYLIST_URL=... al compilar en tu PC. Opcionales: PLAYLIST_TOKEN (repo privado) y
// ADMIN_PIN (PIN para cambiar la lista desde dentro de la app).
fun cfg(name: String): String =
    (System.getenv(name) ?: (project.findProperty(name) as String?) ?: "").trim()

fun sha256(text: String): String {
    if (text.isEmpty()) return ""
    val digest = MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
    return digest.joinToString("") { b: Byte -> "%02x".format(b) }
}

// Ofuscación simple (XOR + Base64). Misma clave que en Secret.kt
fun obfuscate(text: String): String {
    if (text.isEmpty()) return ""
    val key = "mitv-2026-k".toByteArray(Charsets.UTF_8)
    val data = text.toByteArray(Charsets.UTF_8)
    val out = ByteArray(data.size) { i -> (data[i].toInt() xor key[i % key.size].toInt()).toByte() }
    return Base64.getEncoder().encodeToString(out)
}

android {
    namespace = "com.mitv.player"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.mitv.player"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
        buildConfigField("String", "PL", "\"${obfuscate(cfg("PLAYLIST_URL"))}\"")
        buildConfigField("String", "TK", "\"${obfuscate(cfg("PLAYLIST_TOKEN"))}\"")
        buildConfigField("String", "PIN", "\"${sha256(cfg("ADMIN_PIN"))}\"")
    }

    // Firma fija: así cada APK nuevo se instala encima del anterior sin desinstalar.
    signingConfigs {
        create("release") {
            storeFile = rootProject.file("keystore/mitv.jks")
            storePassword = "mitv-store-2026"
            keyAlias = "mitv"
            keyPassword = "mitv-store-2026"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = signingConfigs.getByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
        viewBinding = true
    }

    lint {
        abortOnError = false
        checkReleaseBuilds = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.recyclerview:recyclerview:1.3.2")
    implementation("androidx.swiperefreshlayout:swiperefreshlayout:1.1.0")
    implementation("androidx.media3:media3-exoplayer:1.4.1")
    implementation("androidx.media3:media3-exoplayer-hls:1.4.1")
    implementation("androidx.media3:media3-exoplayer-dash:1.4.1")
    implementation("androidx.media3:media3-ui:1.4.1")
    implementation("com.github.bumptech.glide:glide:4.16.0")
}
