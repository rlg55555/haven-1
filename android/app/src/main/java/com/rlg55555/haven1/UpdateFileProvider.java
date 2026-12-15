package com.rlg55555.haven1;

import androidx.core.content.FileProvider;

/** Its own FileProvider so it never clashes with Capacitor's. Shares downloaded updates with Android's installer. */
public class UpdateFileProvider extends FileProvider {}
