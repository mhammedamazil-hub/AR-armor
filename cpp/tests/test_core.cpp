// arvision — core state-machine tests (no OpenCV, no camera, no GUI).
// Verifies the exact behaviour the website relies on: fist hysteresis,
// hold timing, cooldown, repulsor charge/cancel/fire, suit transitions.

#include <cstdio>
#include <string>

#include "arvision/gesture.hpp"

using namespace arvision;

static int g_failures = 0;

static void check(bool ok, const std::string& what) {
  std::printf("%s  %s\n", ok ? "PASS" : "FAIL", what.c_str());
  if (!ok) ++g_failures;
}

static const double kDt = 1.0 / 30.0;

// Feed `score` for `seconds`, return whether a toggle edge occurred.
static bool feed(ArControl& c, double score, double seconds,
                 SuitState expectBefore = SuitState::Unarmoured) {
  bool toggled = false;
  const int n = (int)(seconds / kDt + 0.5);
  for (int i = 0; i < n; ++i) {
    GestureInput in;
    in.fistScore = score;
    in.dt = kDt;
    if (c.suit() != expectBefore && !toggled) break;
    const auto r = c.update(in);
    if (r.toggled) toggled = true;
  }
  return toggled;
}

int main() {
  // 1) sustained strong fist toggles after ~0.55 s (within 0.9 s)
  {
    ArControl c;
    GestureInput in;
    in.fistScore = 0.95;
    bool toggled = false;
    double t = 0;
    while (t < 1.5 && !toggled) {
      in.dt = kDt;
      toggled = c.update(in).toggled;
      t += kDt;
    }
    check(toggled && t >= 0.5 && t <= 0.95,
          "strong fist toggles in 0.5..0.95s (got " + std::to_string(t) + ")");
    check(c.suit() == SuitState::Assembling, "suit enters ASSEMBLING");
  }

  // 2) mid-band score (0.5, between exit 0.40 and enter 0.60) never starts a hold
  {
    ArControl c;
    check(!feed(c, 0.5, 2.0), "score in hysteresis band does not toggle");
    check(c.update({}).fistHold == 0.0, "hold stays at 0 in the band");
  }

  // 3) hysteresis: hold started at 0.9 survives a dip into the band, resets below exit
  {
    ArControl c;
    GestureInput in;
    in.fistScore = 0.95;
    in.dt = kDt;
    for (int i = 0; i < 10; ++i) c.update(in);  // ~0.33s of hold
    check(c.update({}).fistHold > 0.1, "hold accumulates at 0.95");
    in.fistScore = 0.5;  // dip into band
    for (int i = 0; i < 15; ++i) c.update(in);  // 0.5s in band
    check(c.update({}).fistHold > 0.1,
          "hold is NOT reset by a dip into the hysteresis band");
    in.fistScore = 0.1;  // clearly open
    for (int i = 0; i < 10; ++i) c.update(in);
    check(c.update({}).fistHold == 0.0,
          "hold resets below the exit threshold");
  }

  // 4) assembly completes after 3.4s, then a fist detaches
  {
    ArControl c;
    check(feed(c, 0.95, 1.0), "toggle to assemble");
    feed(c, 0.0, 4.0, SuitState::Assembling);  // wait out the animation
    check(c.suit() == SuitState::Armoured,
          "suit reaches ARMOURED after the choreography");
    bool toggled = false;
    for (int i = 0; i < 60 && !toggled; ++i) {
      GestureInput in;
      in.fistScore = 0.95;
      in.dt = kDt;
      toggled = c.update(in).toggled;
    }
    check(toggled && c.suit() == SuitState::Detaching,
          "fist while armoured starts DETACHING");
    feed(c, 0.0, 3.0, SuitState::Detaching);
    check(c.suit() == SuitState::Unarmoured,
          "suit returns to UNARMOURED after detach");
  }

  // 5) cooldown blocks an immediate second toggle
  {
    ArControl c;
    check(feed(c, 0.95, 1.0), "first toggle fires");
    // still inside the 2.4s cooldown: keep fisting
    bool second = feed(c, 0.95, 1.0, c.suit());
    check(!second, "cooldown blocks a second toggle within 2.4s");
  }

  // 6) repulsor: armoured + extended + open charges, cancel works, 5s fires
  {
    ArControl c;
    c.forceSuit(SuitState::Armoured);
    GestureInput in;
    in.openScore = 0.9;
    in.armExtended = true;
    in.dt = kDt;
    auto r = c.update(in);
    check(r.repulsor == RepulsorState::Idle,
          "charge does not start before the 0.3s arm-hold");
    for (int i = 0; i < 12; ++i) r = c.update(in);  // 0.4s
    check(r.repulsor == RepulsorState::Charging,
          "repulsor starts charging after arm-hold");
    for (int i = 0; i < 40; ++i) r = c.update(in);  // ~1.3s
    check(r.charge > 0.2 && r.charge < 0.5, "charge grows over time");
    in.armExtended = false;  // break the pose
    r = c.update(in);
    check(r.charge == 0.0 && r.repulsor == RepulsorState::Idle,
          "breaking the pose cancels the charge");
    // full 5s hold -> fire
    in.armExtended = true;
    for (int i = 0; i < 12; ++i) r = c.update(in);
    bool fired = false;
    for (int i = 0; i < 5 * 30 + 10 && !fired; ++i) fired = c.update(in).fired;
    check(fired, "5 second open-palm hold fires the repulsor");
  }

  // 7) unarmoured + extended arm -> blocked hint, no charge
  {
    ArControl c;
    GestureInput in;
    in.openScore = 0.95;
    in.armExtended = true;
    in.dt = kDt;
    for (int i = 0; i < 60; ++i) c.update(in);
    check(c.update(in).repulsor == RepulsorState::Blocked,
          "repulsor stays BLOCKED while unarmoured");
  }

  std::printf(g_failures == 0 ? "\nALL CORE TESTS PASSED\n"
                              : "\n%d CORE TEST(S) FAILED\n",
              g_failures);
  return g_failures == 0 ? 0 : 1;
}
