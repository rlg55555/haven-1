package com.rlg55555.haven1;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(UpdaterPlugin.class); // in-app updates (must come before super.onCreate)
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
