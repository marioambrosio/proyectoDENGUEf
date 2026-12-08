#include <stdio.h>
#include "../envio_radar/sas.h"
int main() { char t[500]; sas::token("radar-iot-hub.azure-devices.net", "esp-sc-01", "dGVzdC1jbGF2ZS1kZS1kaXNwb3NpdGl2by0xMjM0NTY3ODkwYWJjZGVm", 1900000000u, t, sizeof t); printf("%s\n", t); return 0; }
