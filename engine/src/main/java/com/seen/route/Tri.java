package com.seen.route;

/** Tri-state road property. MISSING means "not recorded in the data", never "absent". */
public enum Tri {
    MISSING, YES, NO;

    @Override
    public String toString() {
        return super.toString().toLowerCase(java.util.Locale.ROOT);
    }
}
