#include <stdio.h>
#include <string.h>
#include "../envio_radar/perfiles.h"
int main(int argc, char** argv) {   // uso: sim_host  -> lee "dep ts dt" por stdin e imprime la lectura y el clima verdadero
  char dep[32]; double ts, dt; char line[128];
  while (fgets(line, sizeof line, stdin)) { char dep2[32]; if (sscanf(line, "%31[^|]|%lf|%lf", dep2, &ts, &dt) != 3) continue; const PerfilSim* P = perfilPorDepartamento(dep2);
    ClimaSim c = sim::clima(*P, ts); LecturaSim l = sim::lectura(*P, ts, dt);
    printf("%s|%.0f|%.4f %.4f %.4f %.4f %.4f %.4f %.4f|%.1f %.1f %.1f %.1f %.1f %d %ld %.1f %.1f %.2f\n", dep2, ts, c.temp, c.hum, c.pres, c.vel, c.ghi, c.tagua, c.bat, l.temp, l.hum, l.pres, l.lluvia, l.viento, l.dir, l.lux, l.uv, l.tagua, l.bat); }
  return 0; }
