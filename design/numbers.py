"""The numbers behind design/assets.md. Run: python design/numbers.py"""
from math import sqrt, exp, pi
c, mp, sb, h, k = 2.998e8, 1.6726e-27, 5.6704e-8, 6.626e-34, 1.381e-23
MT = 4.184e15
print("MOTION: gamma, blueshift ahead, brightening ahead (D^4), speed it appears to approach at, J/kg, Mt TNT/kg")
for n, b in [("missile v2", .5), ("colony ship v2", .6), ("missile drive 3", .8), ("colony ship drive 3", .96), ("v3 slow weapon", .25), ("v3 fast weapon", .75)]:
    g = 1 / sqrt(1 - b * b); D = sqrt((1 + b) / (1 - b)); e = (g - 1) * c * c
    heat = lambda nn: g * nn * 1e6 * (g - 1) * mp * c * c * b * c
    T = lambda nn: (heat(nn) / sb) ** .25
    print(f"{n:20} {b:.2f}c g={g:.3f} D={D:.2f} D4={D**4:.0f} appears {b/(1-b):.2f}c  {e:.2e} J/kg {e/MT:.2f} Mt/kg | nose: n=1/cc {heat(1):.2e} W/m2 {T(1):.0f}K; n=100/cc {T(100):.0f}K")
print("v3 check, 3 light-turns: slow travel", 3/.25, "seen for", 3/.25-3, "| fast", 3/.75, "seen for", 3/.75-3)
print("energy ratio fast/slow per kg", ((1/sqrt(1-.75**2)-1)/(1/sqrt(1-.25**2)-1)))
for n, b in [("v2 .5c", .5), ("v3 .25c", .25), ("v3 .75c", .75)]: print("tonnes for a Chicxulub-size 4e23 J:", n, f"{4e23/((1/sqrt(1-b*b)-1)*c*c)/1e3:,.0f}")
L = 3.828e26; AU = 1.496e11
print("collector shell at 1 AU, outer side radiating:", round((L/(4*pi*AU**2*sb))**.25), "K; Wien peaks um:", {T: round(2898/T, 1) for T in (300, 394, 600, 1500, 3000, 5800)})
print("Sun binding energy ~", f"{1.5*6.674e-11*(1.989e30)**2/6.957e8:.1e} J (n=3 polytrope); in kg at .5c:", f"{1.5*6.674e-11*(1.989e30)**2/6.957e8/((1/sqrt(.75)-1)*c*c):.1e}")
# blackbody -> sRGB using Wyman et al. CIE fits
def cie(l):
    g = lambda m, a, b: exp(-.5 * ((l - m) * (a if l < m else b)) ** 2)
    return (1.056*g(599.8,.0264,.0323)+.362*g(442,.0624,.0374)-.065*g(501.1,.0490,.0382), .821*g(568.8,.0213,.0247)+.286*g(530.9,.0613,.0322), 1.217*g(437,.0845,.0278)+.681*g(459,.0385,.0725))
def rgb(T):
    X = Y = Z = 0
    for l in range(380, 781, 2):
        m = l * 1e-9; B = 1 / (m**5 * (exp(h*c/(m*k*T)) - 1)); x, y, z = cie(l); X += B*x; Y += B*y; Z += B*z
    r = [3.2406*X-1.5372*Y-.4986*Z, -.9689*X+1.8758*Y+.0415*Z, .0557*X-.204*Y+1.057*Z]; r = [max(v, 0) for v in r]; M = max(r)
    return "#" + "".join(f"{round(255 * (12.92*v if v <= .0031308 else 1.055*v**(1/2.4)-.055)):02x}" for v in (x / M for x in r))
print("COLOUR", {f"{T}K": rgb(T) for T in (1000, 1500, 2000, 3000, 3700, 4500, 5800, 7500, 9500, 20000)})
print("3000K dwarf, seen from the bow at .6c looks like", 6000, rgb(6000), "| astern", 1500, rgb(1500))
g = lambda b: 1 / sqrt(1 - b * b)
print("fast/slow mass ratio that gives v3's 4x cost:", round(4 * (g(.25) - 1) / (g(.75) - 1), 3))
print("one gram of dust at .75c:", round((g(.75) - 1) * c * c / 1e3 / 4.184e12, 1), "kilotons")
print("dust dimming, magnitudes per light-year:", {n: round(n * 9.461e17 / 1.9e21, 4) for n in (1, 100, 10000)})
print("years per turn, if neighbours 0.61 light-turns apart match real ones:", [round(.554 * d ** (-1 / 3) * 3.2616 / .61, 1) for d in (.08, .1)])
