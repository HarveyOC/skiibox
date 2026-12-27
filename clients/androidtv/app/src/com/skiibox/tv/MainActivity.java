package com.skiibox.tv;

import android.app.Activity;
import android.content.Context;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

/**
 * Fire TV and Google TV launcher: a full-screen WebView that shows the bundled server-address page,
 * then the TV interface served by skiibox at /tv (so the screens update with the Docker image).
 * Remote keys the WebView may not pass to pages (Back, Guide, CH+/−, playback and colour buttons)
 * are re-sent as the webOS key codes the TV interface already understands.
 */
public class MainActivity extends Activity {
    private static final String USER_AGENT_TAG = " skiibox-androidtv/0.2.0";
    private WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        web.setBackgroundColor(0xFF000000);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true); // honour the pages' width=1920 viewport
        s.setLoadWithOverviewMode(true);
        s.setAllowFileAccess(true); // the bundled launcher page
        s.setUserAgentString(s.getUserAgentString() + USER_AGENT_TAG);

        // Lets the pages' window.close() exit the app, as it does on webOS.
        web.addJavascriptInterface(new Bridge(), "SkiiboxApp");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public void onPageFinished(WebView view, String url) {
                view.evaluateJavascript("window.close = function () { SkiiboxApp.exit(); };", null);
            }
        });

        setContentView(web);
        hideSystemUi();
        if (savedInstanceState == null) web.loadUrl("file:///android_asset/index.html");
        else web.restoreState(savedInstanceState);
        web.requestFocus();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent e) {
        // OK on a text field opens the TV keyboard. The page would take it as "next field", as the
        // keyboard's own Enter does.
        if (e.getKeyCode() == KeyEvent.KEYCODE_DPAD_CENTER && web.onCheckIsTextEditor()) {
            if (e.getAction() == KeyEvent.ACTION_UP) {
                ((InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE)).showSoftInput(web, 0);
            }
            return true;
        }
        int code = webKeyCode(e.getKeyCode());
        if (code == 0) return super.dispatchKeyEvent(e);
        if (e.getAction() == KeyEvent.ACTION_DOWN && e.getRepeatCount() == 0) {
            web.evaluateJavascript(
                "(function(){var t=document.activeElement||document.body||document;"
                    + "t.dispatchEvent(new KeyboardEvent('keydown',{keyCode:" + code + ",which:" + code
                    + ",bubbles:true,cancelable:true}));})();",
                null);
        }
        return true;
    }

    /** Android key → the key code the skiibox pages expect, or 0 to let the WebView handle it. */
    private static int webKeyCode(int key) {
        switch (key) {
            case KeyEvent.KEYCODE_BACK: return 461; // webOS Back
            case KeyEvent.KEYCODE_MENU:
            case KeyEvent.KEYCODE_GUIDE: return 458; // webOS GUIDE
            case KeyEvent.KEYCODE_CHANNEL_UP: return 33;
            case KeyEvent.KEYCODE_CHANNEL_DOWN: return 34;
            case KeyEvent.KEYCODE_MEDIA_PLAY: return 415;
            case KeyEvent.KEYCODE_MEDIA_PAUSE: return 19;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE: return 463;
            case KeyEvent.KEYCODE_MEDIA_REWIND: return 412;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD: return 417;
            case KeyEvent.KEYCODE_INFO: return 457;
            case KeyEvent.KEYCODE_PROG_RED: return 403;
            case KeyEvent.KEYCODE_CAPTIONS:
            case KeyEvent.KEYCODE_PROG_GREEN: return 404;
            case KeyEvent.KEYCODE_PROG_YELLOW: return 405;
            case KeyEvent.KEYCODE_PROG_BLUE: return 406;
            default: return 0;
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemUi();
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    @Override
    protected void onPause() {
        super.onPause();
        web.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
    }

    @Override
    protected void onDestroy() {
        web.destroy();
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }

    private class Bridge {
        @JavascriptInterface
        public void exit() {
            runOnUiThread(new Runnable() {
                @Override
                public void run() {
                    finish();
                }
            });
        }
    }
}
