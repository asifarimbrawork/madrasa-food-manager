package com.madrasa.foodmanager;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final String GPAY_PACKAGE = "com.google.android.apps.nbu.paisa.user";
    private ActivityResultLauncher<Intent> upiLauncher;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        upiLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                String rawResponse = "";
                if (result.getData() != null) {
                    String resp = result.getData().getStringExtra("response");
                    if (resp != null) rawResponse = resp;
                }
                String parsedStatus = parseUpiStatus(result.getResultCode(), rawResponse);
                dispatchUpiResultToWeb(parsedStatus, rawResponse);
            }
        );

        super.onCreate(savedInstanceState);

        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().addJavascriptInterface(new UpiBridge(), "AndroidUpi");
        }
    }

    private String parseUpiStatus(int resultCode, String rawResponse) {
        if (rawResponse != null && !rawResponse.isEmpty()) {
            String[] parts = rawResponse.split("&");
            for (String part : parts) {
                String[] kv = part.split("=", 2);
                if (kv.length == 2 && kv[0].trim().equalsIgnoreCase("status")) {
                    String val = kv[1].trim().toUpperCase();
                    if (val.equals("SUCCESS")) return "SUCCESS";
                    if (val.equals("SUBMITTED") || val.equals("PENDING")) return "SUBMITTED";
                    if (val.equals("FAILURE") || val.equals("FAILED")) return "FAILURE";
                }
            }
        }
        if (resultCode == Activity.RESULT_CANCELED) {
            return "CANCELLED";
        }
        return "UNKNOWN";
    }

    private void dispatchUpiResultToWeb(String status, String rawResponse) {
        runOnUiThread(() -> {
            if (getBridge() == null || getBridge().getWebView() == null) return;
            try {
                JSONObject payload = new JSONObject();
                payload.put("status", status);
                payload.put("rawResponse", rawResponse != null ? rawResponse : "");
                String js = "window.dispatchEvent(new CustomEvent('upiPaymentResult', { detail: "
                    + payload.toString() + " }));";
                getBridge().getWebView().evaluateJavascript(js, null);
            } catch (Exception ignored) {}
        });
    }

    public class UpiBridge {
        @JavascriptInterface
        public boolean isAvailable() {
            return true;
        }

        @JavascriptInterface
        public void pay(String upiUrl, boolean preferGPay) {
            runOnUiThread(() -> {
                try {
                    Uri uri = Uri.parse(upiUrl);
                    Intent intent = new Intent(Intent.ACTION_VIEW, uri);

                    if (preferGPay) {
                        Intent gpayIntent = new Intent(Intent.ACTION_VIEW, uri);
                        gpayIntent.setPackage(GPAY_PACKAGE);
                        if (gpayIntent.resolveActivity(getPackageManager()) != null) {
                            upiLauncher.launch(gpayIntent);
                            return;
                        }
                    }

                    if (intent.resolveActivity(getPackageManager()) != null) {
                        upiLauncher.launch(Intent.createChooser(intent, "Pay with UPI App"));
                    } else {
                        dispatchUpiResultToWeb("NO_APP", "No UPI app installed");
                    }
                } catch (Exception e) {
                    dispatchUpiResultToWeb("ERROR", e.getMessage());
                }
            });
        }
    }
}
