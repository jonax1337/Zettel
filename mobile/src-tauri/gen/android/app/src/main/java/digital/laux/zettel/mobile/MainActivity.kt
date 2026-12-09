package digital.laux.zettel.mobile

import android.os.Bundle
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

class MainActivity : TauriActivity() {
  private val systemBars = SystemBars(this)

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
  }

  // Older Android WebViews report no safe-area inset for the navigation bar when the app draws edge to
  // edge, so the page also reads the system bars from here (mobile/src/system-bars.ts).
  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(systemBars, "ZettelSystemBars")
    ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
      val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
      systemBars.updateInsets(bars.top, bars.right, bars.bottom, bars.left, view.resources.displayMetrics.density)
      webView.evaluateJavascript("window.dispatchEvent(new Event('zettel-insets'))", null)
      ViewCompat.onApplyWindowInsets(view, insets)
    }
  }
}

/** The page's view of the system bars: their size in CSS pixels, and the colour of their icons. */
class SystemBars(private val activity: MainActivity) {
  @Volatile private var insetsJson = """{"top":0,"right":0,"bottom":0,"left":0}"""

  fun updateInsets(top: Int, right: Int, bottom: Int, left: Int, density: Float) {
    insetsJson = """{"top":${top / density},"right":${right / density},"bottom":${bottom / density},"left":${left / density}}"""
  }

  @JavascriptInterface
  fun insets(): String = insetsJson

  /** The app has its own light and dark theme, so the bar icons follow the page, not the system. */
  @JavascriptInterface
  fun useDarkIcons(dark: Boolean) {
    activity.runOnUiThread {
      val controller = WindowCompat.getInsetsController(activity.window, activity.window.decorView)
      controller.isAppearanceLightStatusBars = dark
      controller.isAppearanceLightNavigationBars = dark
    }
  }
}
