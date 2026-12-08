// Genera el token SAS de IoT Hub EN EL DISPOSITIVO con la clave del dispositivo: ya no hay que renovar tokens a mano cada 30 dias.
// SHA-256/HMAC/Base64 propios (sin dependencias) para poder probarlos en un PC contra Node/Python.
#pragma once
#include <stdint.h>
#include <string.h>
#include <stdio.h>
namespace sas {
struct Sha { uint32_t h[8]; uint8_t b[64]; uint64_t n; int l; };
static const uint32_t K[64] = {0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2};
inline uint32_t rr(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }
inline void blk(Sha& s, const uint8_t* p) { uint32_t w[64], a, b, c, d, e, f, g, h; for (int i = 0; i < 16; i++) w[i] = (uint32_t)p[4*i] << 24 | (uint32_t)p[4*i+1] << 16 | (uint32_t)p[4*i+2] << 8 | p[4*i+3];
  for (int i = 16; i < 64; i++) { uint32_t s0 = rr(w[i-15], 7) ^ rr(w[i-15], 18) ^ (w[i-15] >> 3), s1 = rr(w[i-2], 17) ^ rr(w[i-2], 19) ^ (w[i-2] >> 10); w[i] = w[i-16] + s0 + w[i-7] + s1; }
  a = s.h[0]; b = s.h[1]; c = s.h[2]; d = s.h[3]; e = s.h[4]; f = s.h[5]; g = s.h[6]; h = s.h[7];
  for (int i = 0; i < 64; i++) { uint32_t S1 = rr(e, 6) ^ rr(e, 11) ^ rr(e, 25), ch = (e & f) ^ (~e & g), t1 = h + S1 + ch + K[i] + w[i], S0 = rr(a, 2) ^ rr(a, 13) ^ rr(a, 22), mj = (a & b) ^ (a & c) ^ (b & c), t2 = S0 + mj; h = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2; }
  s.h[0] += a; s.h[1] += b; s.h[2] += c; s.h[3] += d; s.h[4] += e; s.h[5] += f; s.h[6] += g; s.h[7] += h; }
inline void init(Sha& s) { static const uint32_t i0[8] = {0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19}; memcpy(s.h, i0, 32); s.n = 0; s.l = 0; }
inline void upd(Sha& s, const uint8_t* d, size_t n) { for (size_t i = 0; i < n; i++) { s.b[s.l++] = d[i]; s.n++; if (s.l == 64) { blk(s, s.b); s.l = 0; } } }
inline void fin(Sha& s, uint8_t* o) { uint64_t bits = s.n * 8; uint8_t p = 0x80; upd(s, &p, 1); p = 0; while (s.l != 56) upd(s, &p, 1); for (int i = 7; i >= 0; i--) { uint8_t x = (uint8_t)(bits >> (8 * i)); upd(s, &x, 1); } for (int i = 0; i < 8; i++) { o[4*i] = s.h[i] >> 24; o[4*i+1] = s.h[i] >> 16; o[4*i+2] = s.h[i] >> 8; o[4*i+3] = s.h[i]; } }
inline void hmac(const uint8_t* key, size_t kl, const uint8_t* m, size_t ml, uint8_t* out) { uint8_t k[64] = {0}, ip[64], op[64], in[32]; if (kl > 64) { Sha s; init(s); upd(s, key, kl); fin(s, k); } else memcpy(k, key, kl);
  for (int i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; } Sha s; init(s); upd(s, ip, 64); upd(s, m, ml); fin(s, in); init(s); upd(s, op, 64); upd(s, in, 32); fin(s, out); }
inline int b64dec(const char* s, uint8_t* o) { int n = 0, v = 0, bits = 0; for (; *s && *s != '='; s++) { int c = *s >= 'A' && *s <= 'Z' ? *s - 'A' : *s >= 'a' && *s <= 'z' ? *s - 'a' + 26 : *s >= '0' && *s <= '9' ? *s - '0' + 52 : *s == '+' ? 62 : *s == '/' ? 63 : -1; if (c < 0) continue; v = (v << 6) | c; bits += 6; if (bits >= 8) { bits -= 8; o[n++] = (v >> bits) & 255; } } return n; }
inline void b64enc(const uint8_t* d, int n, char* o) { static const char* T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"; int i = 0, j = 0; for (; i + 2 < n; i += 3) { o[j++] = T[d[i] >> 2]; o[j++] = T[((d[i] & 3) << 4) | (d[i+1] >> 4)]; o[j++] = T[((d[i+1] & 15) << 2) | (d[i+2] >> 6)]; o[j++] = T[d[i+2] & 63]; }
  if (n - i == 1) { o[j++] = T[d[i] >> 2]; o[j++] = T[(d[i] & 3) << 4]; o[j++] = '='; o[j++] = '='; } else if (n - i == 2) { o[j++] = T[d[i] >> 2]; o[j++] = T[((d[i] & 3) << 4) | (d[i+1] >> 4)]; o[j++] = T[(d[i+1] & 15) << 2]; o[j++] = '='; } o[j] = 0; }
inline void urlenc(const char* s, char* o) { static const char* H = "0123456789ABCDEF"; for (; *s; s++) { char c = *s; if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '~') *o++ = c; else { *o++ = '%'; *o++ = H[(uint8_t)c >> 4]; *o++ = H[c & 15]; } } *o = 0; }
// token = SharedAccessSignature sr=<host>/devices/<id>&sig=<firma>&se=<expira>   (misma construccion que func-radar/src/lib/riesgo.js)
inline void token(const char* host, const char* id, const char* keyB64, uint32_t expira, char* out, size_t cap) {
  char uri[200], uriEnc[320], msg[360], sigB64[64], sigEnc[200]; uint8_t key[64], mac[32]; snprintf(uri, sizeof uri, "%s/devices/%s", host, id); urlenc(uri, uriEnc);
  int kl = b64dec(keyB64, key); snprintf(msg, sizeof msg, "%s\n%lu", uriEnc, (unsigned long)expira); hmac(key, kl, (const uint8_t*)msg, strlen(msg), mac); b64enc(mac, 32, sigB64); urlenc(sigB64, sigEnc);
  snprintf(out, cap, "SharedAccessSignature sr=%s&sig=%s&se=%lu", uriEnc, sigEnc, (unsigned long)expira); }
}  // namespace sas
