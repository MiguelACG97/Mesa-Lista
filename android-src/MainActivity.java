package com.miguelacg.mesalista;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SegundoPlanoPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
