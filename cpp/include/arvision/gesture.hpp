// arvision — core control logic (NO OpenCV dependency).
// Direct port of the website's gesture/suit state machines so the native
// tracker and the browser experience share identical timing constants:
//   website/gestures/index.ts + website/animations/assembly.ts
// Pure C++17 header-only — unit-tested without any camera or GUI.

#pragma once

#include <algorithm>
#include <cmath>
#include <string>

namespace arvision {

/** Exponential moving average (mirrors tracking/smoothing.ts Ema). */
class Ema {
 public:
  explicit Ema(double alpha = 0.45) : alpha_(alpha) {}
  double step(double x) {
    v_ = initialized_ ? alpha_ * x + (1.0 - alpha_) * v_ : x;
    initialized_ = true;
    return v_;
  }
  void reset() {
    initialized_ = false;
    v_ = 0.0;
  }
  double value() const { return v_; }

 private:
  double alpha_;
  double v_ = 0.0;
  bool initialized_ = false;
};

enum class SuitState { Unarmoured, Assembling, Armoured, Detaching };
enum class RepulsorState { Idle, Blocked, Charging, Firing, Cooldown };

inline const char* suitName(SuitState s) {
  switch (s) {
    case SuitState::Unarmoured: return "UNARMOURED";
    case SuitState::Assembling: return "ASSEMBLING";
    case SuitState::Armoured: return "ARMOURED";
    case SuitState::Detaching: return "DETACHING";
  }
  return "?";
}

inline const char* repulsorName(RepulsorState s) {
  switch (s) {
    case RepulsorState::Idle: return "idle";
    case RepulsorState::Blocked: return "blocked";
    case RepulsorState::Charging: return "charging";
    case RepulsorState::Firing: return "firing";
    case RepulsorState::Cooldown: return "cooldown";
  }
  return "?";
}

struct GestureInput {
  double fistScore = 0.0;    // raw 0..1 this frame (from hand analyzer)
  double openScore = 0.0;    // raw 0..1 this frame
  bool armExtended = false;  // hand close to camera (large apparent size)
  double dt = 1.0 / 30.0;    // seconds since last update
};

struct ControlResult {
  SuitState suit = SuitState::Unarmoured;
  double suitProgress = 1.0;  // 0..1 while assembling/detaching
  double fistHold = 0.0;      // 0..1 hold progress toward toggle
  double fistScore = 0.0;     // smoothed fist confidence
  bool fistArmed = false;
  double charge = 0.0;        // 0..1 repulsor charge
  RepulsorState repulsor = RepulsorState::Idle;
  std::string hint;
  bool fired = false;         // edge: shot left this frame
  bool toggled = false;       // edge: suit transition started this frame
};

/**
 * Combined gesture engine + suit state machine.
 * Constants are byte-for-byte the website values.
 */
class ArControl {
 public:
  // gesture thresholds (website/gestures/index.ts)
  static constexpr double kFistEnter = 0.60;
  static constexpr double kFistExit = 0.40;
  static constexpr double kFistHoldS = 0.55;
  static constexpr double kCooldownS = 2.4;
  static constexpr double kChargeS = 5.0;
  static constexpr double kArmHoldS = 0.3;
  static constexpr double kOpenThreshold = 0.70;
  // suit choreography (website/animations/assembly.ts)
  static constexpr double kAssembleTotal = 3.4;
  static constexpr double kDetachTotal = 2.4;

  ControlResult update(const GestureInput& in) {
    const double dt = std::clamp(in.dt, 0.0, 0.1);
    ControlResult out;
    if (cooldown_ > 0.0) cooldown_ -= dt;
    if (fireTimer_ > 0.0) fireTimer_ -= dt;

    // ---- smoothed fist confidence (EMA + enter/exit hysteresis) ----
    fistSmoothed_ = fistEma_.step(std::clamp(in.fistScore, 0.0, 1.0));
    const double fs = fistSmoothed_;
    const bool canToggle =
        (suit_ == SuitState::Unarmoured || suit_ == SuitState::Armoured) &&
        cooldown_ <= 0.0;
    if (fs >= kFistEnter && canToggle) {
      fistHold_ += dt;
    } else if (fs < kFistExit) {
      fistHold_ = std::max(0.0, fistHold_ - dt * 3.0);
    }
    // inside the band: hold steady (neither grows nor resets)

    // ---- suit state machine ----
    out.toggled = false;
    if (fistHold_ >= kFistHoldS) {
      fistHold_ = 0.0;
      cooldown_ = kCooldownS;
      charge_ = 0.0;
      repulsor_ = RepulsorState::Idle;
      out.toggled = true;
      if (suit_ == SuitState::Unarmoured) {
        suit_ = SuitState::Assembling;
        animT_ = 0.0;
      } else if (suit_ == SuitState::Armoured) {
        suit_ = SuitState::Detaching;
        animT_ = 0.0;
      }
    }
    if (suit_ == SuitState::Assembling || suit_ == SuitState::Detaching) {
      animT_ += dt;
      const double total =
          suit_ == SuitState::Assembling ? kAssembleTotal : kDetachTotal;
      if (animT_ >= total) {
        suit_ = suit_ == SuitState::Assembling ? SuitState::Armoured
                                               : SuitState::Unarmoured;
        animT_ = total;
      }
    }

    // ---- repulsor ----
    out.fired = false;
    const bool armoured = suit_ == SuitState::Armoured;
    const bool openEnough = in.openScore > kOpenThreshold;
    switch (repulsor_) {
      case RepulsorState::Idle:
      case RepulsorState::Blocked: {
        if (!armoured) {
          repulsor_ = RepulsorState::Blocked;
          if (suit_ == SuitState::Assembling) {
            hint_ = "ASSEMBLING — STAND BY";
          } else if (suit_ == SuitState::Detaching) {
            hint_ = "DETACHING…";
          } else if (fs >= 0.30) {
            hint_ = "FIST " + pct(fs) + " — KEEP HOLDING…";
          } else {
            hint_ = "CLOSE FIST + HOLD TO ASSEMBLE";
          }
        } else if (in.armExtended && openEnough) {
          armHold_ += dt;
          hint_ = "HOLD OPEN PALM STEADY…";
          if (armHold_ >= kArmHoldS) {
            repulsor_ = RepulsorState::Charging;
            charge_ = 0.0;
          }
        } else {
          armHold_ = 0.0;
          if (fs >= 0.30) {
            hint_ = "FIST " + pct(fs) + " — KEEP HOLDING…";
          } else {
            hint_ = "EXTEND ARM + OPEN PALM TO CHARGE REPULSOR";
          }
        }
        break;
      }
      case RepulsorState::Charging: {
        if (armoured && in.armExtended && openEnough) {
          charge_ += dt / kChargeS;
          hint_ = charge_ >= 1.0
                      ? "FIRING!"
                      : "REPULSOR CHARGING " +
                            std::to_string((int)(charge_ * 100)) + "%";
          if (charge_ >= 1.0) {
            charge_ = 1.0;
            repulsor_ = RepulsorState::Firing;
            fireTimer_ = 0.45;
            out.fired = true;
          }
        } else {
          charge_ = 0.0;
          armHold_ = 0.0;
          repulsor_ = RepulsorState::Idle;
          hint_ = "CHARGE CANCELLED";
        }
        break;
      }
      case RepulsorState::Firing: {
        if (fireTimer_ <= 0.0) {
          repulsor_ = RepulsorState::Cooldown;
          fireTimer_ = 1.1;
          charge_ = 0.0;
        }
        hint_ = "REPULSOR FIRED";
        break;
      }
      case RepulsorState::Cooldown: {
        if (fireTimer_ <= 0.0) repulsor_ = RepulsorState::Idle;
        hint_ = "REPULSOR COOLDOWN…";
        break;
      }
    }

    out.suit = suit_;
    out.suitProgress =
        (suit_ == SuitState::Assembling || suit_ == SuitState::Detaching)
            ? std::clamp(animT_ /
                         (suit_ == SuitState::Assembling ? kAssembleTotal
                                                         : kDetachTotal),
                         0.0, 1.0)
            : 1.0;
    out.fistHold = std::clamp(fistHold_ / kFistHoldS, 0.0, 1.0);
    out.fistScore = fs;
    out.fistArmed = fs >= kFistEnter;
    out.charge = charge_;
    out.repulsor = repulsor_;
    out.hint = hint_;
    return out;
  }

  SuitState suit() const { return suit_; }
  double fistScore() const { return fistSmoothed_; }

  /** Test hook: put the machine straight into a suit state. */
  void forceSuit(SuitState s) {
    suit_ = s;
    animT_ = s == SuitState::Assembling || s == SuitState::Detaching ? 0.0
                                                                     : 999.0;
    fistHold_ = 0.0;
    cooldown_ = 0.0;
    fistEma_.reset();
    fistSmoothed_ = 0.0;
    charge_ = 0.0;
    armHold_ = 0.0;
    repulsor_ = RepulsorState::Idle;
  }

 private:
  static std::string pct(double v) {
    return std::to_string((int)std::lround(v * 100)) + "%";
  }

  SuitState suit_ = SuitState::Unarmoured;
  RepulsorState repulsor_ = RepulsorState::Idle;
  Ema fistEma_{0.45};
  double fistSmoothed_ = 0.0;
  double fistHold_ = 0.0;
  double cooldown_ = 0.0;
  double armHold_ = 0.0;
  double charge_ = 0.0;
  double fireTimer_ = 0.0;
  double animT_ = 999.0;
  std::string hint_ = "CLOSE FIST + HOLD TO ASSEMBLE";
};

}  // namespace arvision
