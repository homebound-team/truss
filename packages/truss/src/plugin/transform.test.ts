import { describe, test, expect } from "vitest";
import { transformTruss, type TransformTrussOptions } from "./transform";
import { loadMapping } from "./index";
import { applyReferencedKeyframes } from "./at-rule-refs";
import { generateCssData, type AtomicRule } from "./emit-css";
import { serializeTrussCss } from "./truss-css";
import { resolve } from "path";
import { normalize } from "./testUtils";

const mapping = loadMapping(resolve(__dirname, "../../../app/src/Css.json"));

describe("transform", () => {
  test("injects structured priorities and one-sided query metadata", () => {
    // Given media and container queries with no upper width bound
    const source = `
      import { Css } from "./Css";
      const a = Css.if("@media (min-width: 600px)").blue.$;
      const b = Css.ifContainer({ gt: 600 }).blue.$;
      `;
    // When we transform the file with CSS injection on
    const transform = expectTrussTransform(source, { injectCss: true });
    // Then each rule carries its priority and its at-rule
    transform.toHaveTrussOutput(
      `
      import { __injectTrussCSS } from "@homebound/truss/runtime";
      __injectTrussCSS({ rules: [{
        priority: 3200,
        className: "media_min_width_600px_blue",
        cssText: "@media (min-width: 600px) { .media_min_width_600px_blue.media_min_width_600px_blue { color: #526675; } }",
        atRule: "@media (min-width: 600px)"
      }, {
        priority: 3300,
        className: "container_min_width_601px_blue",
        cssText: "@container (min-width: 601px) { .container_min_width_601px_blue.container_min_width_601px_blue { color: #526675; } }",
        atRule: "@container (min-width: 601px)"
      }] });
      const a = { color: "media_min_width_600px_blue" };
      const b = { color: "container_min_width_601px_blue" };
      import "virtual:truss:test-css";
      `,
      `
      @media (min-width: 600px) {
        .media_min_width_600px_blue.media_min_width_600px_blue { color: #526675; }
      }
      @container (min-width: 601px) {
        .container_min_width_601px_blue.container_min_width_601px_blue { color: #526675; }
      }
      `,
    );
  });

  test("injects property registrations alongside variable atomic rules", () => {
    // Given a border color supplied through a custom property
    const source = `
      import { Css, Tokens } from "./Css";
      const s = Css.bc(Tokens.ThemeAccent).$;
      `;
    // When we transform the file with CSS injection on
    const transform = expectTrussTransform(source, { injectCss: true });
    // Then the injection registers the property next to the variable rule
    transform.toHaveTrussOutput(
      `
      import { Tokens } from "./Css";
      __injectTrussCSS({
        rules: [{ priority: 2000.5, className: "bc_var", cssText: ".bc_var { border-color: var(--borderColor); }" }],
        properties: [{ varName: "--borderColor", cssText: "@property --borderColor { syntax: \\"*\\"; inherits: false; }" }]
      });
      const s = { borderColor: ["bc_var", { "--borderColor": "var(--theme-accent)" }] };
      import "virtual:truss:test-css";
      import { __injectTrussCSS } from "@homebound/truss/runtime";
      `,
      `
      .bc_var { border-color: var(--borderColor); }
      @property --borderColor { syntax: "*"; inherits: false; }
      `,
    );
  });

  test("does not inject an empty atomic payload", () => {
    // Given an empty Css chain that emits no CSS
    const source = `import { Css } from "./Css"; const s = Css.$;`;
    // When we transform the file with CSS injection on
    const transform = expectTrussTransform(source, { injectCss: true });
    // Then no injection call is emitted
    transform.toHaveTrussOutput(
      `import { __injectTrussCSS } from "@homebound/truss/runtime"; const s = {}; import "virtual:truss:test-css";`,
      "",
    );
  });

  test("returns null for files without Css import", () => {
    expectTrussTransform(`
      const x = 1;
    `).toEqual({ code: null, css: "" });
  });

  test("returns null for files that import Css but don't use .$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const x = Css.df;
    `).toEqual({ code: null, css: "" });
  });

  test("static chain: Css.df.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df" };
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("static chain: Css.sbwn.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.sbwn.$;
    `).toHaveTrussOutput(
      `
      const s = { scrollbarWidth: "sbwn" };
    `,
      `
      .sbwn {
        scrollbar-width: none;
      }
    `,
    );
  });

  test('param chain: Css.sbw("thin").$', () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.sbw("thin").$;
    `).toHaveTrussOutput(
      `
      const s = { scrollbarWidth: "sbwt" };
    `,
      `
      .sbwt {
        scrollbar-width: thin;
      }
    `,
    );
  });

  test("static chain: Css.ovwbw.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ovwbw.$;
    `).toHaveTrussOutput(
      `
      const s = { overflowWrap: "ovwbw" };
    `,
      `
      .ovwbw {
        overflow-wrap: break-word;
      }
    `,
    );
  });

  test('param chain: Css.ovw("anywhere").$', () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ovw("anywhere").$;
    `).toHaveTrussOutput(
      `
      const s = { overflowWrap: "ovwa" };
    `,
      `
      .ovwa {
        overflow-wrap: anywhere;
      }
    `,
    );
  });

  test("keeps runtime import rewrites on the former Css import line", () => {
    const output = transformTruss(
      `
      import { keepMe } from "./other";
      import { Css } from "./Css";

      const el = <div css={Css.black.$} className="extra" />;
      const value = keepMe();
    `,
      "test.tsx",
      mapping,
    )?.code;

    expect(lineOf(output!, 'import { mergeProps } from "@homebound/truss/runtime";')).toBe(2);
    expect(lineOf(output!, "const el =")).toBe(4);
  });

  test("returns a source map for rewritten files", () => {
    const result = transformTruss(
      `import { Css } from "./Css"; const el = <div css={Css.black.$} />;`,
      "test.tsx",
      mapping,
    );

    expect(result?.map).toMatchObject({
      sources: ["test.tsx"],
    });
  });

  test("multi-getter chain: Css.df.aic.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.aic.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df", alignItems: "aic" };
    `,
      `
      .aic {
        align-items: center;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test('param chain: Css.sst("x mandatory").ssa("start").$', () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.sst("x mandatory").ssa("start").$;
    `).toHaveTrussOutput(
      `
      const s = { scrollSnapType: "sst_x_mandatory", scrollSnapAlign: "ssa_start" };
    `,
      `
      .sst_x_mandatory {
        scroll-snap-type: x mandatory;
      }
      .ssa_start {
        scroll-snap-align: start;
      }
    `,
    );
  });

  test('param chain: Css.ssa("center").$', () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ssa("center").$;
    `).toHaveTrussOutput(
      `
      const s = { scrollSnapAlign: "ssa_center" };
    `,
      `
      .ssa_center {
        scroll-snap-align: center;
      }
    `,
    );
  });

  test("param chain: transform + animation properties", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.transformBox("fill-box").transformOrigin("center").transform("scale(0.5)")
        .animationName("aiStarLoader").animationDuration("1500ms").animationIterationCount("infinite")
        .animationTimingFunction("ease-in-out").animationDelay("500ms").$;
    `).toHaveTrussOutput(
      `
      const s = {
        transformBox: "transformBox_fill_box",
        transformOrigin: "tfo_center",
        transform: "tf_scale_0_5",
        animationName: "animn_aiStarLoader",
        animationDuration: "animdu_1500ms",
        animationIterationCount: "animic_infinite",
        animationTimingFunction: "animtf_ease_in_out",
        animationDelay: "animd_500ms"
      };
    `,
      `
      .animd_500ms {
        animation-delay: 500ms;
      }
      .animdu_1500ms {
        animation-duration: 1500ms;
      }
      .animic_infinite {
        animation-iteration-count: infinite;
      }
      .animn_aiStarLoader {
        animation-name: aiStarLoader;
      }
      .animtf_ease_in_out {
        animation-timing-function: ease-in-out;
      }
      .tf_scale_0_5 {
        transform: scale(0.5);
      }
      .tfo_center {
        transform-origin: center;
      }
      .transformBox_fill_box {
        transform-box: fill-box;
      }
    `,
    );
  });

  test('param chain: Css.animation("pulse 2s ease-in-out infinite").$', () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.animation("pulse 2s ease-in-out infinite").$;
    `).toHaveTrussOutput(
      `
      const s = { animation: "anim_pulse_2s_ease_in_out_infinite" };
    `,
      `
      .anim_pulse_2s_ease_in_out_infinite {
        animation: pulse 2s ease-in-out infinite;
      }
      @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
    `,
    );
  });

  test("names a keyframe through its own method", () => {
    // Given the `pulse` keyframe animated through the method its config entry generates
    const source = `
      import { Css } from "./Css";
      const s = Css.pulse("2s ease-in-out infinite").$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then it resolves to the rule the spelled-out `Css.animation("pulse 2s ease-in-out infinite")` makes,
    // so the two spellings share one class rather than writing the same declaration twice
    transform.toHaveTrussOutput(
      `
      const s = { animation: "anim_pulse_2s_ease_in_out_infinite" };
      `,
      `
      .anim_pulse_2s_ease_in_out_infinite { animation: pulse 2s ease-in-out infinite; }
      @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
      `,
    );
  });

  test("keeps the keyframe name in front of a runtime animation value", () => {
    // Given a keyframe method whose value is a runtime expression, i.e. only the duration varies
    const source = `
      import { Css } from "./Css";
      function f(timing: string) { return Css.pulse(timing).$; }
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the name is written into the custom property, since the value alone would not name it
    transform.toHaveTrussOutput(
      `
      import { maybeCssVar } from "@homebound/truss/runtime";
      function f(timing: string) { return { animation: ["animation_var", { "--animation": \`pulse \${maybeCssVar(timing)}\` }] }; }
      `,
      `
      .animation_var { animation: var(--animation); }
      @property --animation { syntax: "*"; inherits: false; }
      @keyframes spin { to { transform: rotate(360deg); } }
      @keyframes sweep { to { --angle: 360deg; } }
      @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
      @keyframes fade-in { from { opacity: 0; } }
      @keyframes float { to { transform: translateY(-4px); } }
      `,
    );
  });

  test("names a keyframe whose method name is not its own", () => {
    // Given the kebab-case `fade-in` keyframe, whose method name has to be camelCased
    // And the `float` keyframe, whose plain name the tachyons `float` method already owns
    const source = `
      import { Css } from "./Css";
      const a = Css.fadeIn("1s ease").$;
      const b = Css.animateFloat("2s ease-in-out infinite").$;
      const c = Css.float("left").$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then each method writes the keyframe name as configured, and `float` still sets the property
    transform.toHaveTrussOutput(
      `
      const a = { animation: "anim_fade_in_1s_ease" };
      const b = { animation: "anim_float_2s_ease_in_out_infinite" };
      const c = { float: "fl" };
      `,
      `
      .anim_fade_in_1s_ease { animation: fade-in 1s ease; }
      .anim_float_2s_ease_in_out_infinite { animation: float 2s ease-in-out infinite; }
      .fl { float: left; }
      @keyframes fade-in { from { opacity: 0; } }
      @keyframes float { to { transform: translateY(-4px); } }
      `,
    );
  });

  test("names a configured keyframe through the Keyframes enum", () => {
    // Given an animation whose name comes from the generated Keyframes enum
    const source = `
      import { Css, Keyframes } from "./Css";
      const s = Css.animationName(Keyframes.Spin).$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the member resolves to the configured name, and its block travels with the rule
    transform.toHaveTrussOutput(
      `
      import { Keyframes } from "./Css";
      const s = { animationName: "animn_spin" };
      `,
      `
      .animn_spin { animation-name: spin; }
      @keyframes spin { to { transform: rotate(360deg); } }
      `,
    );
  });

  test("interpolates a Keyframes member into an animation shorthand", () => {
    // Given the shorthand built as a template literal around the enum member
    const source = `
      import { Css, Keyframes } from "./Css";
      const s = Css.animation(\`\${Keyframes.Spin} 0.8s linear infinite\`).$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the whole value resolves at build time, so it is a static class rather than a runtime var
    transform.toHaveTrussOutput(
      `
      import { Keyframes } from "./Css";
      const s = { animation: "anim_spin_0_8s_linear_infinite" };
      `,
      `
      .anim_spin_0_8s_linear_infinite { animation: spin 0.8s linear infinite; }
      @keyframes spin { to { transform: rotate(360deg); } }
      `,
    );
  });

  test("interpolates a token into a larger value as var()", () => {
    // Given a token used inside a function rather than as the whole value
    const source = `
      import { Css, Tokens } from "./Css";
      const s = Css.add("backgroundImage", \`conic-gradient(from \${Tokens.Angle}, red, blue)\`).$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the interpolation is wrapped, since a bare `--angle` is not a value
    transform.toHaveTrussOutput(
      `
      import { Tokens } from "./Css";
      const s = { backgroundImage: "bgi_conic_gradient_from_var_angle_red_blue" };
      `,
      `
      .bgi_conic_gradient_from_var_angle_red_blue { background-image: conic-gradient(from var(--angle), red, blue); }
      `,
    );
  });

  test("rejects an animation name that config.keyframes does not declare", () => {
    // Given a misspelling of the configured `spin` keyframe
    const source = `
      import { Css } from "./Css";
      const s = Css.animation("spinn 1s linear infinite").$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the build reports the unknown name with the nearest configured one
    transform.toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: Unknown keyframes \\"spinn\\" - add it to config.keyframes. Did you mean \\"spin\\"? (test.tsx:2)");
      const s = {};
      `,
      ``,
    );
  });

  test("rejects a Keyframes member that config.keyframes does not declare", () => {
    // Given a misspelling of the `Spin` enum member
    const source = `
      import { Css, Keyframes } from "./Css";
      const s = Css.animationName(Keyframes.Spinn).$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the member is reported the same way a mistyped token is
    transform.toHaveTrussOutput(
      `
      import { Keyframes } from "./Css";
      console.error("[truss] Unsupported pattern: Unknown keyframes \\"Spinn\\" - add it to config.keyframes. Did you mean \\"Spin\\"? (test.tsx:2)");
      const s = {};
      `,
      ``,
    );
  });

  test("accepts a keyframe name another stylesheet defines and writes no block", () => {
    // Given `aiStarLoader`, which truss-config declares as null because a global stylesheet owns it
    const source = `
      import { Css } from "./Css";
      const s = Css.animationName("aiStarLoader").$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the name passes the check, and Truss emits only the rule
    transform.toHaveTrussOutput(
      `
      const s = { animationName: "animn_aiStarLoader" };
      `,
      `
      .animn_aiStarLoader { animation-name: aiStarLoader; }
      `,
    );
  });

  test("keeps every keyframe when an animation value is only known at runtime", () => {
    // Given an animation whose value is a runtime expression, so no name is visible to the build
    const source = `
      import { Css } from "./Css";
      function f(motion: string) { return Css.animation(motion).$; }
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then no block is pruned, since the browser may ask for any of them
    transform.toHaveTrussOutput(
      `
      import { maybeCssVar } from "@homebound/truss/runtime";
      function f(motion: string) { return { animation: ["animation_var", { "--animation": maybeCssVar(motion) }] }; }
      `,
      `
      .animation_var { animation: var(--animation); }
      @property --animation { syntax: "*"; inherits: false; }
      @keyframes spin { to { transform: rotate(360deg); } }
      @keyframes sweep { to { --angle: 360deg; } }
      @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
      @keyframes fade-in { from { opacity: 0; } }
      @keyframes float { to { transform: translateY(-4px); } }
      `,
    );
  });

  test("animating a registered property emits the keyframe that sets it", () => {
    // Given the `sweep` keyframe, whose only declaration is the registered `--angle` token
    const source = `
      import { Css } from "./Css";
      const s = Css.animation("sweep 2s linear infinite").$;
      `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the keyframe body carries the custom property the browser interpolates
    transform.toHaveTrussOutput(
      `
      const s = { animation: "anim_sweep_2s_linear_infinite" };
      `,
      `
      .anim_sweep_2s_linear_infinite { animation: sweep 2s linear infinite; }
      @keyframes sweep { to { --angle: 360deg; } }
      `,
    );
  });

  test("param chain: individual transform properties", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.rotate("45deg").scale("1.5").translate("10px 20px").$;
    `).toHaveTrussOutput(
      `
      const s = { rotate: "rot_45deg", scale: "sc_1_5", translate: "tsl_10px_20px" };
    `,
      `
      .rot_45deg {
        rotate: 45deg;
      }
      .sc_1_5 {
        scale: 1.5;
      }
      .tsl_10px_20px {
        translate: 10px 20px;
      }
    `,
    );
  });

  test("param chain: transition properties with a pseudo selector", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.transitionProperty("transform").transitionDuration("200ms").onHover.transform("scale(1.1)").$;
    `).toHaveTrussOutput(
      `
      const s = {
        transitionProperty: "tsnp_transform",
        transitionDuration: "tsndu_200ms",
        transform: "h_tf_scale_1_1"
      };
    `,
      `
      .tsndu_200ms {
        transition-duration: 200ms;
      }
      .tsnp_transform {
        transition-property: transform;
      }
      .h_tf_scale_1_1:hover {
        transform: scale(1.1);
      }
    `,
    );
  });

  // The param method's abbreviation is the property name, so it emits the same class as the
  // `add("transition", ...)` escape hatch above -- migrating off `add()` doesn't churn the CSS.
  test("param chain: Css.transition() matches the add() class name", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const el = <div css={Css.mt2.transition("all 240ms").$} />;
    `).toHaveTrussOutput(
      `
      const el = <div className="mt2 tsn_all_240ms" />;
    `,
      `
      .tsn_all_240ms {
        transition: all 240ms;
      }
      .mt2 {
        margin-top: calc(var(--t-spacing) * 2);
      }
    `,
    );
  });

  test("param chain: Css.animationDuration(variable).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.animationDuration(ms).$;
    `).toHaveTrussOutput(
      `
      import { maybeCssVar } from "@homebound/truss/runtime";
      const s = { animationDuration: ["animationDuration_var", { "--animationDuration": maybeCssVar(ms) }] };
    `,
      `
      .animationDuration_var {
        animation-duration: var(--animationDuration);
      }
      @property --animationDuration {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("css prop on JSX: css={Css.df.$}", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const el = <div css={Css.df.$} />;
    `).toHaveTrussOutput(
      `
      const el = <div className="df" />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("css prop with multi-getter: css={Css.df.aic.black.$}", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const el = <div css={Css.df.aic.black.$} />;
    `).toHaveTrussOutput(
      `
      const el = <div className="df aic black" />;
    `,
      `
      .aic {
        align-items: center;
      }
      .black {
        color: #353535;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("RuntimeCss expressions inside useRuntimeStyle are not transformed", () => {
    expectTrussTransform(`
      import { useRuntimeStyle } from "@homebound/truss/runtime";
      import { Css, RuntimeCss } from "./Css";
      const space = 2;
      useRuntimeStyle({ ".foo": RuntimeCss.blue.$, ".bar": RuntimeCss.mt(space).$ });
      const el = <div css={Css.df.$} />;
    `).toHaveTrussOutput(
      `
      import { useRuntimeStyle } from "@homebound/truss/runtime";
      import { RuntimeCss } from "./Css";
      const space = 2;
      useRuntimeStyle({ ".foo": RuntimeCss.blue.$, ".bar": RuntimeCss.mt(space).$ });
      const el = <div className="df" />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("returns null for files that only use RuntimeCss with useRuntimeStyle", () => {
    expect(
      transformTruss(
        snippet(`
          import { useRuntimeStyle } from "@homebound/truss/runtime";
          import { RuntimeCss } from "./Css";
          useRuntimeStyle({ ".foo": RuntimeCss.blue.$ });
        `),
        "test.tsx",
        mapping,
      ),
    ).toBeNull();
  });

  test("debug mode rewrites jsx css props through trussProps", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const el = <div css={Css.df.aic.$} />;
    `,
      { debug: true },
    ).toHaveTrussOutput(
      `
      import { trussProps, TrussDebugInfo } from "@homebound/truss/runtime";
      const el = <div {...trussProps({ display: ["df", new TrussDebugInfo("test.tsx:2")], alignItems: "aic" })} />;
    `,
      `
      .aic {
        align-items: center;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("debug mode keeps debug info in non-jsx style objects", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const s = Css.df.$;
    `,
      { debug: true },
    ).toHaveTrussOutput(
      `
      import { TrussDebugInfo } from "@homebound/truss/runtime";
      const s = { display: ["df", new TrussDebugInfo("test.tsx:2")] };
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("debug mode keeps mergeProps for className composition", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const el = <div className="existing" css={Css.df.$} />;
    `,
      {
        debug: true,
      },
    ).toHaveTrussOutput(
      `
      import { mergeProps, TrussDebugInfo } from "@homebound/truss/runtime";
      const el = <div {...mergeProps("existing", undefined, { display: ["df", new TrussDebugInfo("test.tsx:2")] })} />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("debug mode adds origin marker className for multi-property segments", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const s = Css.bb.$;
    `,
      { debug: true },
    ).toHaveTrussOutput(
      `
      import { TrussDebugInfo } from "@homebound/truss/runtime";
      const s = { className_bb: "bb", borderBottomStyle: ["bbs_solid", new TrussDebugInfo("test.tsx:2")], borderBottomWidth: "bbw_1px" };
    `,
      `
      .bbs_solid {
        border-bottom-style: solid;
      }
      .bbw_1px {
        border-bottom-width: 1px;
      }
    `,
    );
  });

  test("debug mode adds origin marker className for variable segments with extra defs", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const lines = getLineCount();
      const s = Css.lineClamp(lines).$;
    `,
      { debug: true },
    ).toHaveTrussOutput(
      `
      import { TrussDebugInfo, maybeCssVar } from "@homebound/truss/runtime";
      const lines = getLineCount();
      const s = {
        className_lineClamp: "lineClamp",
        WebkitLineClamp: ["lineClamp_var", { "--WebkitLineClamp": maybeCssVar(lines) }, new TrussDebugInfo("test.tsx:3")],
        overflow: "oh",
        display: "d_negwebkit_box",
        WebkitBoxOrient: "wbo_vertical",
        textOverflow: "to_ellipsis"
      };
    `,
      `
      .oh {
        overflow: hidden;
      }
      .d_negwebkit_box {
        display: -webkit-box;
      }
      .to_ellipsis {
        text-overflow: ellipsis;
      }
      .wbo_vertical {
        -webkit-box-orient: vertical;
      }
      .lineClamp_var {
        -webkit-line-clamp: var(--WebkitLineClamp);
      }
      @property --WebkitLineClamp {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("variable with literal arg: Css.mt(2).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mt(2).$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "mt2" };
    `,
      `
      .mt2 {
        margin-top: calc(var(--t-spacing) * 2);
      }
    `,
    );
  });

  test("variable with string literal: Css.mt('10px').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mt("10px").$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "mt_10px" };
    `,
      `
      .mt_10px {
        margin-top: 10px;
      }
    `,
    );
  });

  test("variable with variable arg: Css.mt(x).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const x = getSomeValue();
      const s = Css.mt(x).$;
    `).toHaveTrussOutput(
      `
      import { maybeCssVar, maybeInc } from "@homebound/truss/runtime";
            const x = getSomeValue();
            const s = { marginTop: ["mt_var", { "--marginTop": maybeCssVar(maybeInc(x)) }] };
    `,
      `
      .mt_var {
        margin-top: var(--marginTop);
      }
      @property --marginTop {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("Px-only file does not import maybeCssVar", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const x = getSomeValue();
      const s = Css.mtPx(x).$;
    `).toHaveTrussOutput(
      `
      const x = getSomeValue();
      const s = { marginTop: ["mt_var", { "--marginTop": \`\${x}px\` }] };
    `,
      `
      .mt_var {
        margin-top: var(--marginTop);
      }
      @property --marginTop {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("increment with custom property literal: Css.mt('--some-variable').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mt("--some-variable").$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: ["mt_var", { "--marginTop": "var(--some-variable)" }] };
    `,
      `
      .mt_var {
        margin-top: var(--marginTop);
      }
      @property --marginTop {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("increment with custom property variable: Css.mt(token).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const token = "--some-variable";
      const s = Css.mt(token).$;
    `).toHaveTrussOutput(
      `
      import { maybeCssVar, maybeInc } from "@homebound/truss/runtime";
      const token = "--some-variable";
      const s = { marginTop: ["mt_var", { "--marginTop": maybeCssVar(maybeInc(token)) }] };
    `,
      `
      .mt_var {
        margin-top: var(--marginTop);
      }
      @property --marginTop {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("delegate with literal: Css.mtPx(12).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mtPx(12).$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "mt_12px" };
    `,
      `
      .mt_12px {
        margin-top: 12px;
      }
    `,
    );
  });

  test("delegate with negative literal evaluates like a positive one: Css.mtPx(-4).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mtPx(-4).$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "mt_neg4px" };
    `,
      `
      .mt_neg4px {
        margin-top: -4px;
      }
    `,
    );
  });

  test("delegate shorthand with negative literal evaluates every longhand: Css.mPx(-1).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mPx(-1).$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "mt_neg1px", marginBottom: "mb_neg1px", marginRight: "mr_neg1px", marginLeft: "ml_neg1px" };
    `,
      `
      .mb_neg1px {
        margin-bottom: -1px;
      }
      .ml_neg1px {
        margin-left: -1px;
      }
      .mr_neg1px {
        margin-right: -1px;
      }
      .mt_neg1px {
        margin-top: -1px;
      }
    `,
    );
  });

  test("delegate shorthand with multiple props appends px: Css.pxPx(x).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const x = getSomeValue();
      const s = Css.pxPx(x).$;
    `).toHaveTrussOutput(
      `
      const x = getSomeValue();
      const s = { paddingLeft: ["px_var", { "--paddingLeft": \`\${x}px\` }], paddingRight: ["px_var", { "--paddingRight": \`\${x}px\` }] };
    `,
      `
      .px_var {
        padding-left: var(--paddingLeft);
        padding-right: var(--paddingRight);
      }
      @property --paddingLeft {
        syntax: "*";
        inherits: false;
      }
      @property --paddingRight {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("delegate shorthand with multiple props supports sqPx: Css.sqPx(x).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const x = getSomeValue();
      const s = Css.sqPx(x).$;
    `).toHaveTrussOutput(
      `
      const x = getSomeValue();
      const s = { height: ["sq_var", { "--height": \`\${x}px\` }], width: ["sq_var", { "--width": \`\${x}px\` }] };
    `,
      `
      .sq_var {
        height: var(--height);
        width: var(--width);
      }
      @property --height {
        syntax: "*";
        inherits: false;
      }
      @property --width {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("non-incremented variable: Css.bc('red').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bc("red").$;
    `).toHaveTrussOutput(
      `
      const s = { borderColor: "bc_red" };
    `,
      `
      .bc_red {
        border-color: red;
      }
    `,
    );
  });

  test("token literal: Css.bc(Tokens.ThemeAccent).$", () => {
    expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const s = Css.bc(Tokens.ThemeAccent).$;
    `).toHaveTrussOutput(
      `
      import { Tokens } from "./Css";
      const s = { borderColor: ["bc_var", { "--borderColor": "var(--theme-accent)" }] };
    `,
      `
      .bc_var {
        border-color: var(--borderColor);
      }
      @property --borderColor {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("custom property string literal: Css.bc('--theme-accent').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bc("--theme-accent").$;
    `).toHaveTrussOutput(
      `
      const s = { borderColor: ["bc_var", { "--borderColor": "var(--theme-accent)" }] };
    `,
      `
      .bc_var {
        border-color: var(--borderColor);
      }
      @property --borderColor {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("add() with token literal: Css.add('borderColor', Tokens.ThemeAccent).$", () => {
    expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const s = Css.add("borderColor", Tokens.ThemeAccent).$;
    `).toHaveTrussOutput(
      `
      import { Tokens } from "./Css";
      const s = { borderColor: ["borderColor_var", { "--borderColor": "var(--theme-accent)" }] };
    `,
      `
      .borderColor_var {
        border-color: var(--borderColor);
      }
      @property --borderColor {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("non-incremented variable with variable: Css.bc(color).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const color = getColor();
      const s = Css.bc(color).$;
    `).toHaveTrussOutput(
      `
      import { maybeCssVar } from "@homebound/truss/runtime";
      const color = getColor();
      const s = { borderColor: ["bc_var", { "--borderColor": maybeCssVar(color) }] };
    `,
      `
      .bc_var {
        border-color: var(--borderColor);
      }
      @property --borderColor {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("variable method keeps extra defs: Css.lineClamp(lines).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const lines = getLineCount();
      const s = Css.lineClamp(lines).$;
    `).toHaveTrussOutput(
      `
      import { maybeCssVar } from "@homebound/truss/runtime";
      const lines = getLineCount();
      const s = {
        WebkitLineClamp: ["lineClamp_var", { "--WebkitLineClamp": maybeCssVar(lines) }],
        overflow: "oh",
        display: "d_negwebkit_box",
        WebkitBoxOrient: "wbo_vertical",
        textOverflow: "to_ellipsis"
      };
    `,
      `
      .oh {
        overflow: hidden;
      }
      .d_negwebkit_box {
        display: -webkit-box;
      }
      .to_ellipsis {
        text-overflow: ellipsis;
      }
      .wbo_vertical {
        -webkit-box-orient: vertical;
      }
      .lineClamp_var {
        -webkit-line-clamp: var(--WebkitLineClamp);
      }
      @property --WebkitLineClamp {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("variable literal keeps extra defs: Css.lineClamp('3').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.lineClamp("3").$;
    `).toHaveTrussOutput(
      `
      const s = {
        WebkitLineClamp: "wlc_3",
        overflow: "oh",
        display: "d_negwebkit_box",
        WebkitBoxOrient: "wbo_vertical",
        textOverflow: "to_ellipsis"
      };
    `,
      `
      .oh {
        overflow: hidden;
      }
      .d_negwebkit_box {
        display: -webkit-box;
      }
      .to_ellipsis {
        text-overflow: ellipsis;
      }
      .wbo_vertical {
        -webkit-box-orient: vertical;
      }
      .wlc_3 {
        -webkit-line-clamp: 3;
      }
    `,
    );
  });

  test("multiple expressions dedup entries", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const a = <div css={Css.df.$} />;
      const b = <div css={Css.df.aic.$} />;
    `,
    ).toHaveTrussOutput(
      `
      const a = <div className="df" />;
      const b = <div className="df aic" />;
    `,
      `
      .aic {
        align-items: center;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("alias expansion: Css.bodyText.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bodyText.$;
    `).toHaveTrussOutput(
      `
      const s = { fontSize: "f14", color: "black" };
    `,
      `
      .black {
        color: #353535;
      }
      .f14 {
        font-size: 14px;
      }
    `,
    );
  });

  test("typography literal: Css.typography('f14').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.typography("f14").$;
    `).toHaveTrussOutput(
      `
      const s = { fontSize: "f14" };
    `,
      `
      .f14 {
        font-size: 14px;
      }
    `,
    );
  });

  test("typography runtime key: Css.typography(key).$", () => {
    const code = `
      import { Css, type Typography } from "./Css";
      const key: Typography = pickType();
      const s = Css.typography(key).$;
    `;

    expectTrussTransform(code).toHaveTrussOutput(
      `
      import type { Typography } from "./Css";
      const __typography = {
        f24: { fontSize: "f24" },
        f18: { fontSize: "f18" },
        f16: { fontSize: "f16" },
        f14: { fontSize: "f14" },
        f12: { fontSize: "f12" },
        f10: { fontSize: "fz_10px", fontWeight: "fw5" }
      };
      const key: Typography = pickType();
      const s = { ...(__typography[key] ?? {}) };
    `,
      `
        .f12 {
          font-size: 12px;
        }
        .f14 {
          font-size: 14px;
        }
        .f16 {
          font-size: 16px;
        }
        .f18 {
          font-size: 18px;
        }
        .f24 {
          font-size: 24px;
        }
        .fw5 {
          font-weight: 500;
        }
        .fz_10px {
          font-size: 10px;
        }
      `,
    );
  });

  test("typography runtime keys across breakpoint contexts", () => {
    expectTrussTransform(
      `
      import { Css, type Typography } from "./Css";
      const key: Typography = pickType();
      const otherKey: Typography = pickOtherType();
      const s = Css.typography(key).ifSm.typography(otherKey).$;
    `,
    ).toHaveTrussOutput(
      `
      import type { Typography } from "./Css";
      const __typography = {
        f24: { fontSize: "f24" },
        f18: { fontSize: "f18" },
        f16: { fontSize: "f16" },
        f14: { fontSize: "f14" },
        f12: { fontSize: "f12" },
        f10: { fontSize: "fz_10px", fontWeight: "fw5" }
      };
      const __typography__sm = {
        f24: { fontSize: "sm_f24" },
        f18: { fontSize: "sm_f18" },
        f16: { fontSize: "sm_f16" },
        f14: { fontSize: "sm_f14" },
        f12: { fontSize: "sm_f12" },
        f10: { fontSize: "sm_fz_10px", fontWeight: "sm_fw5" }
      };
      const key: Typography = pickType();
      const otherKey: Typography = pickOtherType();
      const s = { ...(__typography[key] ?? {}), ...(__typography__sm[otherKey] ?? {}) };
    `,
      `
      .f12 {
        font-size: 12px;
      }
      .f14 {
        font-size: 14px;
      }
      .f16 {
        font-size: 16px;
      }
      .f18 {
        font-size: 18px;
      }
      .f24 {
        font-size: 24px;
      }
      .fw5 {
        font-weight: 500;
      }
      .fz_10px {
        font-size: 10px;
      }
      @media screen and (max-width: 599px) {
        .sm_f12.sm_f12 {
          font-size: 12px;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_f14.sm_f14 {
          font-size: 14px;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_f16.sm_f16 {
          font-size: 16px;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_f18.sm_f18 {
          font-size: 18px;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_f24.sm_f24 {
          font-size: 24px;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_fw5.sm_fw5 {
          font-weight: 500;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_fz_10px.sm_fz_10px {
          font-size: 10px;
        }
      }
    `,
    );
  });

  test("Css import is removed when only Css is imported", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df" };
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("type-only remainder becomes a type-only import", () => {
    // Given a file that imports Css alongside a type from the same module
    // And the type is still referenced in an annotation, so its binding must survive
    const source = `
      import { Css, type Properties } from "./Css";
      export function Foo(p: Properties) {
        return Css.df.$;
      }
    `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the remaining import becomes type-only
    transform.toHaveTrussOutput(
      `
      import type { Properties } from "./Css";
      export function Foo(p: Properties) {
        return { display: "df" };
      }
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("value remainder keeps the import runnable", () => {
    // Given a file that imports Css alongside both a value and a type from the same module
    // And the value keeps the declaration a real import, so it must not become type-only
    const source = `
      import { Css, Palette, type Properties } from "./Css";
      export function Foo(p: Properties) {
        return [Css.df.$, Palette.Black];
      }
    `;
    // When we transform the file
    const transform = expectTrussTransform(source);
    // Then the remaining import stays a value import
    transform.toHaveTrussOutput(
      `
      import { Palette, type Properties } from "./Css";
      export function Foo(p: Properties) {
        return [{ display: "df" }, Palette.Black];
      }
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("Css specifier removed but Palette kept", () => {
    expectTrussTransform(`
      import { Css, Palette } from "./Css";
      const s = Css.df.$;
      const c = Palette.Black;
    `).toHaveTrussOutput(
      `
      import { Palette } from "./Css";
      const s = { display: "df" };
      const c = Palette.Black;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("multi-property static: Css.ba.$ (border)", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ba.$;
    `).toHaveTrussOutput(
      `
      const s = { borderStyle: "bss", borderWidth: "bw1" };
    `,
      `
      .bss {
        border-style: solid;
      }
      .bw1 {
        border-width: 1px;
      }
    `,
    );
  });

  test("mixed static and variable: Css.df.mt(2).black.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.mt(2).black.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df", marginTop: "mt2", color: "black" };
    `,
      `
      .black {
        color: #353535;
      }
      .df {
        display: flex;
      }
      .mt2 {
        margin-top: calc(var(--t-spacing) * 2);
      }
    `,
    );
  });

  test("onHover pseudo: Css.black.onHover.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.onHover.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "black h_blue" };
    `,
      `
      .black {
        color: #353535;
      }
      .h_blue:hover {
        color: #526675;
      }
    `,
    );
  });

  test("onHover with multi-property: Css.onHover.ba.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.onHover.ba.$;
    `).toHaveTrussOutput(
      `
      const s = { borderStyle: "h_bss", borderWidth: "h_bw1" };
    `,
      `
      .h_bss:hover {
        border-style: solid;
      }
      .h_bw1:hover {
        border-width: 1px;
      }
    `,
    );
  });

  test("onFocus pseudo: Css.onFocus.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.onFocus.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "f_blue" };
    `,
      `
      .f_blue:focus {
        color: #526675;
      }
    `,
    );
  });

  test("onFocusWithin pseudo: Css.onFocusWithin.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.onFocusWithin.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "fw_blue" };
    `,
      `
      .fw_blue:focus-within {
        color: #526675;
      }
    `,
    );
  });

  test("ifFirstOfType pseudo: Css.ifFirstOfType.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifFirstOfType.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "fot_blue" };
    `,
      `
      .fot_blue:first-of-type {
        color: #526675;
      }
    `,
    );
  });

  test("ifLastOfType pseudo: Css.ifLastOfType.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifLastOfType.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "lot_blue" };
    `,
      `
      .lot_blue:last-of-type {
        color: #526675;
      }
    `,
    );
  });

  test("onHover with variable literal: Css.onHover.bc('red').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.onHover.bc("red").$;
    `).toHaveTrussOutput(
      `
      const s = { borderColor: "h_bc_red" };
    `,
      `
      .h_bc_red:hover {
        border-color: red;
      }
    `,
    );
  });

  test("onHover with variable variable: Css.onHover.bc(color).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const color = getColor();
      const s = Css.onHover.bc(color).$;
    `).toHaveTrussOutput(
      `
      import { maybeCssVar } from "@homebound/truss/runtime";
      const color = getColor();
      const s = { borderColor: ["h_bc_var", { "--h_borderColor": maybeCssVar(color) }] };
    `,
      `
      .h_bc_var:hover {
        border-color: var(--h_borderColor);
      }
      @property --h_borderColor {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("container query pseudo: Css.ifContainer({ gt, lt }).gc('span 2').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifContainer({ gt: 600, lt: 960 }).gc("span 2").$;
    `).toHaveTrussOutput(
      `
      const s = { gridColumn: "container_min_width_601px_and_max_width_960px_gc_span_2" };
    `,
      `
      @container (min-width: 601px) and (max-width: 960px) {
        .container_min_width_601px_and_max_width_960px_gc_span_2.container_min_width_601px_and_max_width_960px_gc_span_2 {
          grid-column: span 2;
        }
      }
    `,
    );
  });

  test("container query merges overlapping property", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.ifContainer({ gt: 600, lt: 960 }).blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "black container_min_width_601px_and_max_width_960px_blue" };
    `,
      `
      .black {
        color: #353535;
      }
      @container (min-width: 601px) and (max-width: 960px) {
        .container_min_width_601px_and_max_width_960px_blue.container_min_width_601px_and_max_width_960px_blue {
          color: #526675;
        }
      }
    `,
    );
  });

  test("container query with named container", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const s = Css.ifContainer({ name: "grid", gt: 600, lt: 960 }).blue.$;
    `,
    ).toHaveTrussOutput(
      `
      const s = { color: "container_grid_min_width_601px_and_max_width_960px_blue" };
    `,
      `
      @container grid (min-width: 601px) and (max-width: 960px) {
        .container_grid_min_width_601px_and_max_width_960px_blue.container_grid_min_width_601px_and_max_width_960px_blue {
          color: #526675;
        }
      }
    `,
    );
  });

  test("different custom queries with the same value get distinct classes", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const a = Css.if("@media (min-width: 600px)").blue.$;
      const b = Css.ifContainer({ gt: 600 }).blue.$;
    `).toHaveTrussOutput(
      `
      const a = { color: "media_min_width_600px_blue" };
      const b = { color: "container_min_width_601px_blue" };
    `,
      `
      @media (min-width: 600px) {
        .media_min_width_600px_blue.media_min_width_600px_blue {
          color: #526675;
        }
      }
      @container (min-width: 601px) {
        .container_min_width_601px_blue.container_min_width_601px_blue {
          color: #526675;
        }
      }
    `,
    );
  });

  test("container query requires literal bounds: emits console.error and preserves valid segments", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const minWidth = getMinWidth();
      const maxWidth = getMaxWidth();
      const s = Css.ifContainer({ gt: minWidth, lt: maxWidth }).blue.$;
    `,
    ).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: ifContainer().gt must be a numeric literal (test.tsx:4)");
      const minWidth = getMinWidth();
      const maxWidth = getMaxWidth();
      const s = { color: "blue" };
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("object spread composition uses native object spread", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";

      const styles = {
        wrapper: {
          ...Css.df.aic.$,
          ...(someCondition ? Css.black.$ : Css.blue.$),
          ...(!compound ? Css.ba.$ : {}),
        },
        hover: Css.bgBlue.$,
      };

      const el = <div css={{ ...styles.wrapper, ...(isHovered ? styles.hover : {}) }} />;
    `,
    ).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      const styles = {
        wrapper: {
          ...{ display: "df", alignItems: "aic" },
          ...(someCondition ? { color: "black" } : { color: "blue" }),
          ...(!compound ? { borderStyle: "bss", borderWidth: "bw1" } : {})
        },
        hover: { backgroundColor: "bgBlue" }
      };
      const el = <div {...trussProps({ ...styles.wrapper, ...(isHovered ? styles.hover : {}) })} />;
    `,
      `
      .bss {
        border-style: solid;
      }
      .bw1 {
        border-width: 1px;
      }
      .aic {
        align-items: center;
      }
      .bgBlue {
        background-color: #526675;
      }
      .black {
        color: #353535;
      }
      .blue {
        color: #526675;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("native object composition stays as-is", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Button(props) {
        const { active, isHovered } = props;
        const baseStyles = {
          ...Css.df.aic.$,
        };
        const activeStyles = {
          ...Css.black.$,
        };
        const hoverStyles = {
          ...Css.blue.$,
        };

        return <div css={{
          ...baseStyles,
          ...(active && activeStyles),
          ...(isHovered && hoverStyles),
        }} />;
      }
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      function Button(props) {
        const { active, isHovered } = props;
        const baseStyles = { ...{ display: "df", alignItems: "aic" } };
        const activeStyles = { ...{ color: "black" } };
        const hoverStyles = { ...{ color: "blue" } };
        return <div {...trussProps({ ...baseStyles, ...(active && activeStyles), ...(isHovered && hoverStyles) })} />;
      }
    `,
      `
      .aic {
        align-items: center;
      }
      .black {
        color: #353535;
      }
      .blue {
        color: #526675;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("Css.props is rewritten to trussProps spread", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Button() {
        const attrs = {
          "data-testid": "button",
          ...Css.props(Css.blue.$),
        };
        return <button {...attrs}>Click me</button>;
      }
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      function Button() {
        const attrs = {
          "data-testid": "button",
          ...trussProps({ color: "blue" })
        };
        return <button {...attrs}>Click me</button>;
      }
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("Css.props in debug mode is rewritten to trussProps", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";

      function Button() {
        const attrs = {
          ...Css.props(Css.df.aic.$),
        };
        return <button {...attrs}>Click me</button>;
      }
    `,
      { debug: true },
    ).toHaveTrussOutput(
      `
      import { trussProps, TrussDebugInfo } from "@homebound/truss/runtime";
      function Button() {
        const attrs = {
          ...trussProps({ display: ["df", new TrussDebugInfo("test.tsx:5")], alignItems: "aic" })
        };
        return <button {...attrs}>Click me</button>;
      }
    `,
      `
      .aic {
        align-items: center;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("Css.props with object literal passes through to trussProps", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Button({ active, styles }) {
        const attrs = {
          "data-testid": "button",
          ...Css.props({
            ...styles.baseStyles,
            ...(active && styles.activeStyles),
          }),
        };
        return <button {...attrs}>Click me</button>;
      }
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      function Button({ active, styles }) {
        const attrs = {
          "data-testid": "button",
          ...trussProps({ ...styles.baseStyles, ...(active && styles.activeStyles) })
        };
        return <button {...attrs}>Click me</button>;
      }
    `,
      ``,
    );
  });

  test("Css.props with sibling className merges via mergeProps", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Button({ asLink, navLink }) {
        const attrs = {
          className: asLink ? navLink : undefined,
          ...Css.props(Css.df.aic.$),
        };
        return <button {...attrs}>Click me</button>;
      }
    `).toHaveTrussOutput(
      `
      import { mergeProps } from "@homebound/truss/runtime";
      function Button({ asLink, navLink }) {
        const attrs = {
          ...mergeProps(asLink ? navLink : undefined, undefined, { display: "df", alignItems: "aic" })
        };
        return <button {...attrs}>Click me</button>;
      }
    `,
      `
      .aic {
        align-items: center;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("Css.props with sibling className and object literal styles", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Button({ asLink, navLink, baseStyles, active, hoverStyles }) {
        const attrs = {
          className: asLink ? navLink : undefined,
          ...Css.props({
            ...Css.df.$,
            ...baseStyles,
            ...(active && hoverStyles),
          }),
        };
        return <button {...attrs}>Click me</button>;
      }
    `).toHaveTrussOutput(
      `
      import { mergeProps } from "@homebound/truss/runtime";
      function Button({ asLink, navLink, baseStyles, active, hoverStyles }) {
        const attrs = {
          ...mergeProps(asLink ? navLink : undefined, undefined, { ...{ display: "df" }, ...baseStyles, ...(active && hoverStyles) })
        };
        return <button {...attrs}>Click me</button>;
      }
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("style object variable in css prop is lowered to trussProps", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const base = Css.df.aic.$;
      const el = <div css={base} />;
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      const base = { display: "df", alignItems: "aic" };
      const el = <div {...trussProps(base)} />;
    `,
      `
      .aic {
        align-items: center;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("mixed css prop spread and Css chain spread are lowered together", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      function Box({ cssProp }) { return <div css={{ ...cssProp, ...Css.df.$ }} />;
      }
    `,
    ).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      function Box({ cssProp }) { return <div {...trussProps({ ...cssProp, ...{ display: "df" } })} />; }
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("external call expression in css prop is wrapped in trussProps", () => {
    expectTrussTransform(`
      import { getFromAnotherFile } from "./other";
      import { Css } from "./Css";

      function Example({ param, content }) {
        return <div css={getFromAnotherFile(param)}><span css={Css.blue.$}>{content}</span></div>;
      }
    `).toHaveTrussOutput(
      `
      import { getFromAnotherFile } from "./other";
      import { trussProps } from "@homebound/truss/runtime";
      function Example({ param, content }) {
        return <div {...trussProps(getFromAnotherFile(param))}><span className="blue">{content}</span></div>;
      }
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("css prop with non-spread property is still wrapped in trussProps", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      const base = Css.df.$;
      const cssProp = getCssProp();
      const el = <div css={{ ...cssProp, foo: true }} />;
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      const base = { display: "df" };
      const cssProp = getCssProp();
      const el = <div {...trussProps({ ...cssProp, foo: true })} />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("conditional css prop with undefined branch is still wrapped", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Repro(props: { enabled: boolean }) {
        return <div css={props.enabled ? Css.pb2.$ : undefined}>hello</div>;
      }
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      function Repro(props: { enabled: boolean; }) {
        return <div {...trussProps(props.enabled ? { paddingBottom: "pb2" } : undefined)}>hello</div>;
      }
    `,
      `
      .pb2 {
        padding-bottom: calc(var(--t-spacing) * 2);
      }
    `,
    );
  });

  test("ordinary object spreads stay objects", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = { foo: true, ...other };
      const t = Css.df.$;
    `).toHaveTrussOutput(
      `
      const s = { foo: true, ...other };
      const t = { display: "df" };
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("style composition objects stay as native object spread", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const borderBottomStyles = Css.bb.$;
      const styles = { activeStyles: { ...Css.black.$, foo: true, ...borderBottomStyles } };
    `,
    ).toHaveTrussOutput(
      `
      const borderBottomStyles = { borderBottomStyle: "bbs_solid", borderBottomWidth: "bbw_1px" };
      const styles = { activeStyles: { ...{ color: "black" }, foo: true, ...borderBottomStyles } };
    `,
      `
      .black {
        color: #353535;
      }
      .bbs_solid {
        border-bottom-style: solid;
      }
      .bbw_1px {
        border-bottom-width: 1px;
      }
    `,
    );
  });

  test("style composition objects can mix Css spreads with external spreads", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const borderBottomStyles = maybeStyles();
      const styles = { activeStyles: { ...Css.black.$, ...borderBottomStyles } };
    `,
    ).toHaveTrussOutput(
      `
      const borderBottomStyles = maybeStyles();
      const styles = { activeStyles: { ...{ color: "black" }, ...borderBottomStyles } };
    `,
      `
      .black {
        color: #353535;
      }
    `,
    );
  });

  test("style composition objects support active and hover style maps with shared border styles", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function getTabStyles() {
        const borderBottomStyles = maybeBorderStyles();
        return {
          baseStyles: Css.df.aic.hPx(32).px1.outline0.black.cursorPointer.$,
          activeStyles: { ...Css.black.br4.$, ...borderBottomStyles },
          disabledStyles: Css.blue.cursorNotAllowed.$,
          focusRingStyles: Css.ba.$,
          hoverStyles: { ...Css.blue.$, ...borderBottomStyles },
          activeHoverStyles: { ...Css.ba.black.$, ...borderBottomStyles },
        };
      }
    `).toHaveTrussOutput(
      `
      function getTabStyles() {
        const borderBottomStyles = maybeBorderStyles();
        return {
          baseStyles: { display: "df", alignItems: "aic", height: "h_32px", paddingLeft: "pl1", paddingRight: "pr1", outline: "ol_0", color: "black", cursor: "cur_pointer" },
          activeStyles: { ...{ color: "black", borderRadius: "br4" }, ...borderBottomStyles },
          disabledStyles: { color: "blue", cursor: "cur_not_allowed" },
          focusRingStyles: { borderStyle: "bss", borderWidth: "bw1" },
          hoverStyles: { ...{ color: "blue" }, ...borderBottomStyles },
          activeHoverStyles: { ...{ borderStyle: "bss", borderWidth: "bw1", color: "black" }, ...borderBottomStyles }
        };
      }
    `,
      `
      .br4 {
        border-radius: 1rem;
      }
      .bss {
        border-style: solid;
      }
      .bw1 {
        border-width: 1px;
      }
      .ol_0 {
        outline: 0;
      }
      .aic {
        align-items: center;
      }
      .black {
        color: #353535;
      }
      .blue {
        color: #526675;
      }
      .cur_not_allowed {
        cursor: not-allowed;
      }
      .cur_pointer {
        cursor: pointer;
      }
      .df {
        display: flex;
      }
      .h_32px {
        height: 32px;
      }
      .pl1 {
        padding-left: calc(var(--t-spacing) * 1);
      }
      .pr1 {
        padding-right: calc(var(--t-spacing) * 1);
      }
    `,
    );
  });

  test("conditional: Css.if(cond).df.else.db.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.if(isActive).df.else.db.$;
    `).toHaveTrussOutput(
      `
      const s = { ...(isActive ? { display: "df" } : { display: "db" }) };
    `,
      `
      .db {
        display: block;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("conditional with preceding styles: Css.p1.if(cond).df.else.db.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.p1.if(isActive).df.else.db.$;
    `).toHaveTrussOutput(
      `
      const s = {
        paddingTop: "pt1",
        paddingBottom: "pb1",
        paddingRight: "pr1",
        paddingLeft: "pl1",
        ...(isActive ? { display: "df" } : { display: "db" })
      };
    `,
      `
      .db {
        display: block;
      }
      .df {
        display: flex;
      }
      .pb1 {
        padding-bottom: calc(var(--t-spacing) * 1);
      }
      .pl1 {
        padding-left: calc(var(--t-spacing) * 1);
      }
      .pr1 {
        padding-right: calc(var(--t-spacing) * 1);
      }
      .pt1 {
        padding-top: calc(var(--t-spacing) * 1);
      }
    `,
    );
  });

  test("else branch includes trailing styles: Css.if(cond).df.else.db.mt1.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.if(isActive).df.else.db.mt1.$;
    `).toHaveTrussOutput(
      `
      const s = { ...(isActive ? { display: "df" } : { display: "db", marginTop: "mt1" }) };
    `,
      `
      .db {
        display: block;
      }
      .df {
        display: flex;
      }
      .mt1 {
        margin-top: calc(var(--t-spacing) * 1);
      }
    `,
    );
  });

  test("end closes an if/else before trailing styles", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.f10.bgWhite.if(isActive).bgBlue.else.bgBlack.end.bgWhite.$;
    `).toHaveTrussOutput(
      `
      const s = {
        fontSize: "fz_10px",
        fontWeight: "fw5",
        backgroundColor: "bgWhite",
        ...(isActive ? { backgroundColor: "bgBlue" } : { backgroundColor: "bgBlack" }),
        backgroundColor: "bgWhite"
      };
    `,
      `
      .bgBlack {
        background-color: #353535;
      }
      .bgBlue {
        background-color: #526675;
      }
      .bgWhite {
        background-color: #fcfcfa;
      }
      .fw5 {
        font-weight: 500;
      }
      .fz_10px {
        font-size: 10px;
      }
    `,
    );
  });

  test("conditional pseudo branch keeps earlier base class on the same property", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.if(isActive).onHover.white.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "black", ...(isActive ? { color: "black h_white" } : {}) };
    `,
      `
        .black {
          color: #353535;
        }
        .h_white:hover {
          color: #fcfcfa;
        }
      `,
    );
  });

  test("conditional else pseudo branch keeps earlier base class on the same property", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.if(isActive).bgBlue.else.onHover.white.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "black", ...(isActive ? { backgroundColor: "bgBlue" } : { color: "black h_white" }) };
    `,
      `
        .bgBlue {
          background-color: #526675;
        }
        .black {
          color: #353535;
        }
        .h_white:hover {
          color: #fcfcfa;
        }
      `,
    );
  });

  test("conditional branch inherits earlier media and relationship context", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const row = Css.newMarker();
      const s = Css.ifSm.when(row, "ancestor", ":hover").if(selected).blue.$;
    `).toHaveTrussOutput(
      `
      const row = Css.newMarker();
      const s = { ...(selected ? { color: "sm_wh_anc_h_row_blue" } : {}) };
    `,
      `
        @media screen and (max-width: 599px) {
          ._row_mrk:hover .sm_wh_anc_h_row_blue.sm_wh_anc_h_row_blue {
            color: #526675;
          }
        }
      `,
    );
  });

  test("conditional same-property replacement does not merge base class into branch", () => {
    // Css.bgBlue.if(selected).bgWhite.$ — when selected, bgWhite replaces bgBlue entirely.
    // The base class should NOT be merged into the then branch.
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bgBlue.if(selected).bgWhite.$;
    `).toHaveTrussOutput(
      `
      const s = { backgroundColor: "bgBlue", ...(selected ? { backgroundColor: "bgWhite" } : {}) };
    `,
      `
      .bgBlue {
        background-color: #526675;
      }
      .bgWhite {
        background-color: #fcfcfa;
      }
    `,
    );
  });

  test("conditional replacement preserves preceding non-overlapping properties", () => {
    // Css.df.aic.bgBlue.if(selected).bgWhite.$ — df and aic should survive the conditional
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.aic.bgBlue.if(selected).bgWhite.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df", alignItems: "aic", backgroundColor: "bgBlue", ...(selected ? { backgroundColor: "bgWhite" } : {}) };
    `,
      `
      .aic {
        align-items: center;
      }
      .bgBlue {
        background-color: #526675;
      }
      .bgWhite {
        background-color: #fcfcfa;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("conditional replacement with many preceding properties and delegates preserves all base classes", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const el = <div css={Css.absolute.bottomPx(4).wPx(4).hPx(4).bgBlue.br4.if(selected && !range_middle).bgWhite.$} />;
    `,
    ).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      const el = <div {...trussProps({
        position: "absolute",
        bottom: "bot_4px",
        width: "w_4px",
        height: "h_4px",
        backgroundColor: "bgBlue",
        borderRadius: "br4",
        ...(selected && !range_middle ? { backgroundColor: "bgWhite" } : {})
      })} />;
    `,
      `
      .br4 {
        border-radius: 1rem;
      }
      .absolute {
        position: absolute;
      }
      .bgBlue {
        background-color: #526675;
      }
      .bgWhite {
        background-color: #fcfcfa;
      }
      .bot_4px {
        bottom: 4px;
      }
      .h_4px {
        height: 4px;
      }
      .w_4px {
        width: 4px;
      }
    `,
    );
  });

  test("conditional variable branch replaces base class on the same property", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.w100.if(isActive).w(getWidth()).$;
    `).toHaveTrussOutput(
      `
      import { maybeCssVar, maybeInc } from "@homebound/truss/runtime";
      const s = { width: "w100", ...(isActive ? { width: ["w_var", { "--width": maybeCssVar(maybeInc(getWidth())) }] } : {}) };
    `,
      `
        .w100 {
          width: 100%;
        }
        .w_var {
          width: var(--width);
        }
        @property --width {
          syntax: "*";
          inherits: false;
        }
      `,
    );
  });

  test("later base-level property replaces earlier base-level property", () => {
    // Css.ba sets borderWidth: "1px", then add("borderWidth", "3px") should replace it, not accumulate
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ba.add("borderWidth", "3px").$;
    `).toHaveTrussOutput(
      `
      const s = { borderStyle: "bss", borderWidth: "bw_3px" };
    `,
      `
      .bss {
        border-style: solid;
      }
      .bw1 {
        border-width: 1px;
      }
      .bw_3px {
        border-width: 3px;
      }
    `,
    );
  });

  test("negative increment: Css.mt(-1).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mt(-1).$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "mt_neg1" };
    `,
      `
      .mt_neg1 {
        margin-top: calc(var(--t-spacing) * -1);
      }
    `,
    );
  });

  test("increment zero: Css.mt(0).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mt(0).$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "mt0" };
    `,
      `
      .mt0 {
        margin-top: calc(var(--t-spacing) * 0);
      }
    `,
    );
  });

  test("static increment getters: Css.mt0.mt1.p1.$ — later mt1 replaces mt0", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.mt0.mt1.p1.$;
    `).toHaveTrussOutput(
      `
      const s = {
        marginTop: "mt1",
        paddingTop: "pt1",
        paddingBottom: "pb1",
        paddingRight: "pr1",
        paddingLeft: "pl1"
      };
    `,
      `
      .mt0 {
        margin-top: calc(var(--t-spacing) * 0);
      }
      .mt1 {
        margin-top: calc(var(--t-spacing) * 1);
      }
      .pb1 {
        padding-bottom: calc(var(--t-spacing) * 1);
      }
      .pl1 {
        padding-left: calc(var(--t-spacing) * 1);
      }
      .pr1 {
        padding-right: calc(var(--t-spacing) * 1);
      }
      .pt1 {
        padding-top: calc(var(--t-spacing) * 1);
      }
    `,
    );
  });

  test("className merging: css + className on same element", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const el = <div className="existing" css={Css.df.$} />;
    `).toHaveTrussOutput(
      `
      import { mergeProps } from "@homebound/truss/runtime";
      const el = <div {...mergeProps("existing", undefined, { display: "df" })} />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("custom className passthrough: Css.className(cls).df.$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const cls = getClass();
      const el = <div css={Css.className(cls).df.$} />;
    `,
    ).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      const cls = getClass();
      const el = <div {...trussProps({ className_cls: cls, display: "df" })} />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("custom className passthrough combines across spread expressions", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = { ...Css.className("foo").$, ...Css.className("bar").$ };
    `).toHaveTrussOutput(
      `
      const s = { ...{ className_foo: "foo" }, ...{ className_bar: "bar" } };
    `,
      ``,
    );
  });

  test("custom style passthrough: Css.blue.mt(x).style(iconVars).$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const x = getMargin();
      const iconVars = { "--icon-primary": color, "--icon-secondary": secondaryColor };
      const el = <div css={Css.blue.mt(x).style(iconVars).$} />;
    `,
    ).toHaveTrussOutput(
      `
      import { trussProps, maybeCssVar, maybeInc } from "@homebound/truss/runtime";
      const x = getMargin();
      const iconVars = { "--icon-primary": color, "--icon-secondary": secondaryColor };
      const el = <div {...trussProps({ color: "blue", marginTop: ["mt_var", { "--marginTop": maybeCssVar(maybeInc(x)) }], style_iconVars: iconVars })} />;
    `,
      `
      .blue {
        color: #526675;
      }
      .mt_var {
        margin-top: var(--marginTop);
      }
      @property --marginTop {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("className merging: css + variable className expression", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const cls = getClass();
      const el = <div className={cls} css={Css.df.$} />;
    `,
    ).toHaveTrussOutput(
      `
      import { mergeProps } from "@homebound/truss/runtime";
      const cls = getClass();
      const el = <div {...mergeProps(cls, undefined, { display: "df" })} />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("style merging: css + style on same element", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const el = <div style={{ minWidth: "fit-content" }} css={Css.blue.$} />;
    `,
    ).toHaveTrussOutput(
      `
      import { mergeProps } from "@homebound/truss/runtime";
      const el = <div {...mergeProps(undefined, { minWidth: "fit-content" }, { color: "blue" })} />;
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("bundled file with multiple @homebound/truss/runtime imports does not duplicate mergeProps", () => {
    expectTrussTransform(`
      import { trussProps } from "@homebound/truss/runtime";
      import { Css } from "./Css";
      const a = <div {...trussProps({ display: "df" })} />;
      const other = someCode();
      import { mergeProps as mergeProps13 } from "@homebound/truss/runtime";
      const b = <div {...mergeProps13("cls", undefined, { display: "df" })} />;
      const el = <div className="existing" css={Css.df.$} />;
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      const a = <div {...trussProps({ display: "df" })} />;
      const other = someCode();
      import { mergeProps as mergeProps13 } from "@homebound/truss/runtime";
      const b = <div {...mergeProps13("cls", undefined, { display: "df" })} />;
      const el = <div {...mergeProps13("existing", undefined, { display: "df" })} />;
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("falls back for maybeInc helper name collisions", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const maybeInc = keepMe();
      const x = getSomeValue();
      const s = Css.mt(x).$;
    `,
    ).toHaveTrussOutput(
      `
      import { maybeCssVar, maybeInc as maybeInc_1 } from "@homebound/truss/runtime";
            const maybeInc = keepMe();
            const x = getSomeValue();
            const s = { marginTop: ["mt_var", { "--marginTop": maybeCssVar(maybeInc_1(x)) }] };
    `,
      `
      .mt_var {
        margin-top: var(--marginTop);
      }
      @property --marginTop {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("onHover on same property merges base+pseudo into single entry", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bgBlue.onHover.bgBlack.$;
    `).toHaveTrussOutput(
      `
      const s = { backgroundColor: "bgBlue h_bgBlack" };
    `,
      `
      .bgBlue {
        background-color: #526675;
      }
      .h_bgBlack:hover {
        background-color: #353535;
      }
    `,
    );
  });

  test("onHover merge: non-overlapping properties kept separate", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.onHover.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df", color: "h_blue" };
    `,
      `
      .df {
        display: flex;
      }
      .h_blue:hover {
        color: #526675;
      }
    `,
    );
  });

  // ── Marker tests ────────────────────────────────────────────────────

  test("Css.marker.$ emits a default marker class", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.marker.$;
    `).toHaveTrussOutput(
      `
      const s = { __marker: "_mrk" };
    `,
      ``,
    );
  });

  test("Css.marker.$ in JSX css prop emits trussProps with marker metadata", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const el = <div css={Css.marker.$} />;
    `).toHaveTrussOutput(
      `
      const el = <div className="_mrk" />;
    `,
      ``,
    );
  });

  test("Css.marker.df.$ combines marker with styles", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.marker.df.$;
    `).toHaveTrussOutput(
      `
      const s = { __marker: "_mrk", display: "df" };
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  test("Css.markerOf(row).$ passes marker variable through", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const row = Css.newMarker();
      const s = Css.markerOf(row).$;
    `).toHaveTrussOutput(
      `
      const row = Css.newMarker();
      const s = { __marker: "_row_mrk" };
    `,
      ``,
    );
  });

  test("marker and when(row, 'ancestor') in same file use same user-defined marker variable", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const row = Css.newMarker();
      const a = Css.markerOf(row).$;
      const b = Css.when(row, "ancestor", ":hover").blue.$;
      `,
    ).toHaveTrussOutput(
      `
      const row = Css.newMarker();
      const a = { __marker: "_row_mrk" };
      const b = { color: "wh_anc_h_row_blue" };
      `,
      `
        ._row_mrk:hover .wh_anc_h_row_blue {
          color: #526675;
        }
      `,
    );
  });

  // ── when() generic API tests ──────────────────────────────────────

  test("Css.when(':hover:not(:disabled)').black.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.when(":hover:not(:disabled)").black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "h_n_d_black" };
    `,
      `
        .h_n_d_black:hover:not(:disabled) {
          color: #353535;
        }
      `,
    );
  });

  test("Css.when('[data-state=\"open\"]').blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.when('[data-state="open"]').blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "data_state_open_blue" };
    `,
      `
        .data_state_open_blue[data-state="open"] {
          color: #526675;
        }
      `,
    );
  });

  test("Css.when(marker, 'ancestor', ':hover').blue.$", () => {
    expectTrussTransform(`
      import { Css, marker } from "./Css";
      const s = Css.when(marker, "ancestor", ":hover").blue.$;
    `).toHaveTrussOutput(
      `
      import { marker } from "./Css";
      const s = { color: "wh_anc_h_blue" };
    `,
      `
        ._mrk:hover .wh_anc_h_blue {
          color: #526675;
        }
      `,
    );
  });

  test("Css.when(customMarker, 'ancestor', ':hover').blue.$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const customMarker = Css.newMarker();
      const s = Css.when(customMarker, "ancestor", ":hover").blue.$;
    `,
    ).toHaveTrussOutput(
      `
      const customMarker = Css.newMarker();
      const s = { color: "wh_anc_h_customMarker_blue" };
    `,
      `
      ._customMarker_mrk:hover .wh_anc_h_customMarker_blue {
        color: #526675;
      }
    `,
    );
  });

  test("Css.when(marker, 'descendant', ':focus').blue.$", () => {
    expectTrussTransform(`
      import { Css, marker } from "./Css";
      const s = Css.when(marker, "descendant", ":focus").blue.$;
    `).toHaveTrussOutput(
      `
      import { marker } from "./Css";
      const s = { color: "wh_desc_f_blue" };
    `,
      `
        .wh_desc_f_blue:has(._mrk:focus) {
          color: #526675;
        }
      `,
    );
  });

  test("Css.when(marker, 'siblingAfter', ':hover').blue.$", () => {
    expectTrussTransform(`
      import { Css, marker } from "./Css";
      const s = Css.when(marker, "siblingAfter", ":hover").blue.$;
    `).toHaveTrussOutput(
      `
      import { marker } from "./Css";
      const s = { color: "wh_sibA_h_blue" };
    `,
      `
        .wh_sibA_h_blue:has(~ ._mrk:hover) {
          color: #526675;
        }
      `,
    );
  });

  test("Css.when(marker, 'siblingBefore', ':hover').blue.$", () => {
    expectTrussTransform(`
      import { Css, marker } from "./Css";
      const s = Css.when(marker, "siblingBefore", ":hover").blue.$;
    `).toHaveTrussOutput(
      `
      import { marker } from "./Css";
      const s = { color: "wh_sibB_h_blue" };
    `,
      `
        ._mrk:hover ~ .wh_sibB_h_blue {
          color: #526675;
        }
      `,
    );
  });

  test("Css.when(marker, 'anySibling', ':hover').blue.$", () => {
    expectTrussTransform(`
      import { Css, marker } from "./Css";
      const s = Css.when(marker, "anySibling", ":hover").blue.$;
    `).toHaveTrussOutput(
      `
      import { marker } from "./Css";
      const s = { color: "wh_anyS_h_blue" };
    `,
      `
        .wh_anyS_h_blue:has(~ ._mrk:hover), ._mrk:hover ~ .wh_anyS_h_blue {
          color: #526675;
        }
      `,
    );
  });

  test("Css.when(row, 'anySibling', ':hover').blue.$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const row = Css.newMarker();
      const s = Css.when(row, "anySibling", ":hover").blue.$;
    `,
    ).toHaveTrussOutput(
      `
      const row = Css.newMarker();
      const s = { color: "wh_anyS_h_row_blue" };
    `,
      `
      .wh_anyS_h_row_blue:has(~ ._row_mrk:hover), ._row_mrk:hover ~ .wh_anyS_h_row_blue {
        color: #526675;
      }
    `,
    );
  });

  test("Css.when(row, 'ancestor', ':hover').ifSm.blue.$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const row = Css.newMarker();
      const s = Css.when(row, "ancestor", ":hover").ifSm.blue.$;
    `,
    ).toHaveTrussOutput(
      `
      const row = Css.newMarker();
      const s = { color: "sm_wh_anc_h_row_blue" };
    `,
      `
      @media screen and (max-width: 599px) {
        ._row_mrk:hover .sm_wh_anc_h_row_blue.sm_wh_anc_h_row_blue {
          color: #526675;
        }
      }
    `,
    );
  });

  test("Css.when(row, 'ancestor', ':hover').onFocus.blue.$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const row = Css.newMarker();
      const s = Css.when(row, "ancestor", ":hover").onFocus.blue.$;
    `,
    ).toHaveTrussOutput(
      `
      const row = Css.newMarker();
      const s = { color: "f_wh_anc_h_row_blue" };
    `,
      `
      ._row_mrk:hover .f_wh_anc_h_row_blue:focus {
        color: #526675;
      }
    `,
    );
  });

  test("Css.when({ ':hover': Css.blue.$, ':focus': Css.white.$ }).black.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.when({ ":hover": Css.blue.$, ":focus": Css.white.$ }).$;
    `).toHaveTrussOutput(
      `
      const s = { color: "black h_blue f_white" };
    `,
      `
        .black {
          color: #353535;
        }
        .h_blue:hover {
          color: #526675;
        }
        .f_white:focus {
          color: #fcfcfa;
        }
      `,
    );
  });

  test("Css.ifSm.when({ ':hover': Css.blue.$, '[aria-disabled=true]': Css.white.$ }).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSm.when({ ":hover": Css.blue.$, "[aria-disabled=true]": Css.white.$ }).$;
    `).toHaveTrussOutput(
      `
      const s = { color: "sm_h_blue sm_aria_disabled_true_white" };
    `,
      `
        @media screen and (max-width: 599px) {
          .sm_aria_disabled_true_white.sm_aria_disabled_true_white[aria-disabled=true] {
            color: #fcfcfa;
          }
        }
        @media screen and (max-width: 599px) {
          .sm_h_blue.sm_h_blue:hover {
            color: #526675;
          }
        }
      `,
    );
  });

  test("Css.when({ ':focus': Css.white.onDisabled.blue.$ }).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.when({ ":focus": Css.white.onDisabled.blue.$ }).$;
    `).toHaveTrussOutput(
      `
      const s = { color: "f_white d_blue" };
    `,
      `
        .d_blue:disabled {
          color: #526675;
        }
        .f_white:focus {
          color: #fcfcfa;
        }
      `,
    );
  });

  test("Css.when({ ':focus': same, ':hover': same }).$ resolves referenced Css values", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Example() {
        const same = Css.blue.$;
        return <div css={Css.when({ ":focus": same, ":hover": same }).$} />;
      }
    `).toHaveTrussOutput(
      `
      function Example() {
        const same = { color: "blue" };
        return <div className="f_blue h_blue" />;
      }
    `,
      `
        .blue {
          color: #526675;
        }
        .h_blue:hover {
          color: #526675;
        }
        .f_blue:focus {
          color: #526675;
        }
      `,
    );
  });

  test("Css.when({ ':focus': same, ':hover': same }).$ stacks referenced breakpoint context", () => {
    expectTrussTransform(`
      import { Css } from "./Css";

      function Example() {
        const same = Css.ifSm.blue.$;
        return <div css={Css.when({ ":focus": same, ":hover": same }).$} />;
      }
    `).toHaveTrussOutput(
      `
      function Example() {
        const same = { color: "sm_blue" };
        return <div className="sm_f_blue sm_h_blue" />;
      }
    `,
      `
        @media screen and (max-width: 599px) {
          .sm_blue.sm_blue {
            color: #526675;
          }
        }
        @media screen and (max-width: 599px) {
          .sm_h_blue.sm_h_blue:hover {
            color: #526675;
          }
        }
        @media screen and (max-width: 599px) {
          .sm_f_blue.sm_f_blue:focus {
            color: #526675;
          }
        }
      `,
    );
  });

  test("Css.when({ hover: Css.blue.$ }).black.$ emits console.error", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.when({ hover: Css.blue.$ }).$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: when({ ... }) selector keys must be string literals (test.tsx:2)");
      const s = { color: "black" };
    `,
      `
        .black {
          color: #353535;
        }
      `,
    );
  });

  test("Css.when({ ':hover': notCss }).black.$ emits console.error", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const notCss = { color: "blue" };
      const s = Css.black.when({ ":hover": notCss }).$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: when({ ... }) values must be Css.*.$ expressions (test.tsx:3)");
      const notCss = { color: "blue" };
      const s = { color: "black" };
    `,
      `
        .black {
          color: #353535;
        }
      `,
    );
  });

  test("Css.when with removed 2-arg relationship form emits console.error", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.when("ancestor", ":hover").blue.$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: when() expects 1 or 3 arguments (selector) or (marker, relationship, pseudo), got 2 (test.tsx:2)");
      const s = { color: "blue" };
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("Css.when with invalid relationship emits console.error", () => {
    expectTrussTransform(`
      import { Css, marker } from "./Css";
      const s = Css.when(marker, "bogus", ":hover").blue.$;
    `).toHaveTrussOutput(
      `
      import { marker } from "./Css";
      console.error("[truss] Unsupported pattern: when() relationship must be one of: ancestor, descendant, anySibling, siblingBefore, siblingAfter -- got \\\"bogus\\\" (test.tsx:2)");
      const s = { color: "blue" };
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("Css.when with non-literal relationship emits console.error", () => {
    expectTrussTransform(`
      import { Css, marker } from "./Css";
      const rel = "ancestor";
      const s = Css.when(marker, rel, ":hover").blue.$;
    `).toHaveTrussOutput(
      `
      import { marker } from "./Css";
      console.error("[truss] Unsupported pattern: when() relationship argument must be a string literal (test.tsx:3)");
      const rel = "ancestor";
      const s = { color: "blue" };
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("markerOf accepts a variable argument", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const row = getMarker();
      const s = Css.markerOf(row).df.$;
    `).toHaveTrussOutput(
      `
      const row = getMarker();
      const s = { __marker: "_row_mrk", display: "df" };
    `,
      `
      .df {
        display: flex;
      }
    `,
    );
  });

  // ── Breakpoint / media query tests ──────────────────────────────────

  test("if(mediaQuery) as pseudo: Css.if('@media screen and (max-width: 599px)').df.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.if("@media screen and (max-width: 599px)").df.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "sm_df" };
    `,
      `
      @media screen and (max-width: 599px) {
        .sm_df.sm_df {
          display: flex;
        }
      }
    `,
    );
  });

  test("if(mediaQuery) merges with base: Css.bgBlue.if('@media screen and (max-width: 599px)').bgBlack.$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const s = Css.bgBlue.if("@media screen and (max-width: 599px)").bgBlack.$;
    `,
    ).toHaveTrussOutput(
      `
      const s = { backgroundColor: "bgBlue sm_bgBlack" };
    `,
      `
      .bgBlue {
        background-color: #526675;
      }
      @media screen and (max-width: 599px) {
        .sm_bgBlack.sm_bgBlack {
          background-color: #353535;
        }
      }
    `,
    );
  });

  test("if(Breakpoints.sm) works like if('@media...')", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.if("@media screen and (min-width: 960px)").df.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "lg_df" };
    `,
      `
      @media screen and (min-width: 960px) {
        .lg_df.lg_df {
          display: flex;
        }
      }
    `,
    );
  });

  test("breakpoint + pseudo combination: Css.ifSm.onHover.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSm.onHover.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "sm_h_blue" };
    `,
      `
      @media screen and (max-width: 599px) {
        .sm_h_blue.sm_h_blue:hover {
          color: #526675;
        }
      }
    `,
    );
  });

  test("Css.end resets accumulated breakpoint and pseudo context", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSm.onHover.blue.end.onFocus.white.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "sm_h_blue f_white" };
    `,
      `
      .f_white:focus {
        color: #fcfcfa;
      }
      @media screen and (max-width: 599px) {
        .sm_h_blue.sm_h_blue:hover {
          color: #526675;
        }
      }
    `,
    );
  });

  test("Css.end resets when() and breakpoint context", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const row = Css.newMarker();
      const s = Css.when(row, "ancestor", ":hover").ifSm.blue.end.bgWhite.$;
    `).toHaveTrussOutput(
      `
      const row = Css.newMarker();
      const s = { color: "sm_wh_anc_h_row_blue", backgroundColor: "bgWhite" };
    `,
      `
      .bgWhite {
        background-color: #fcfcfa;
      }
      @media screen and (max-width: 599px) {
        ._row_mrk:hover .sm_wh_anc_h_row_blue.sm_wh_anc_h_row_blue {
          color: #526675;
        }
      }
    `,
    );
  });

  test("base + breakpoint + pseudo: Css.black.ifSm.onHover.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.ifSm.onHover.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "black sm_h_blue" };
    `,
      `
      .black {
        color: #353535;
      }
      @media screen and (max-width: 599px) {
        .sm_h_blue.sm_h_blue:hover {
          color: #526675;
        }
      }
    `,
    );
  });

  test("base + breakpoint color + breakpoint+pseudo color: Css.black.ifSm.white.onHover.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.black.ifSm.white.onHover.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "black sm_white sm_h_blue" };
    `,
      `
      .black {
        color: #353535;
      }
      @media screen and (max-width: 599px) {
        .sm_white.sm_white {
          color: #fcfcfa;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_h_blue.sm_h_blue:hover {
          color: #526675;
        }
      }
    `,
    );
  });

  test("breakpoint only: Css.ifSm.df.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSm.df.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "sm_df" };
    `,
      `
      @media screen and (max-width: 599px) {
        .sm_df.sm_df {
          display: flex;
        }
      }
    `,
    );
  });

  test("breakpoint else uses the complementary screen query", () => {
    const input = `
      import { Css } from "./Css";
      const s = Css.ifSm.black.else.white.$;
    `;

    expectTrussTransform(input).toHaveTrussOutput(
      `
      const s = { color: "sm_black mdandup_white" };
    `,
      `
      @media screen and (min-width: 600px) {
        .mdandup_white.mdandup_white {
          color: #fcfcfa;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_black.sm_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("end closes a breakpoint else before trailing styles", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSm.black.else.white.end.df.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "sm_black mdandup_white", display: "df" };
    `,
      `
      .df {
        display: flex;
      }
      @media screen and (min-width: 600px) {
        .mdandup_white.mdandup_white {
          color: #fcfcfa;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_black.sm_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("raw media else uses the complementary screen query", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const s = Css.if("@media screen and (max-width: 599px)").black.else.white.$;
    `,
    ).toHaveTrussOutput(
      `
      const s = { color: "sm_black mdandup_white" };
    `,
      `
      @media screen and (min-width: 600px) {
        .mdandup_white.mdandup_white {
          color: #fcfcfa;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_black.sm_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("overlapping breakpoints emit the wider query first so the narrower one wins", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifMdAndUp.white.ifLg.black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "mdandup_white lg_black" };
    `,
      `
      @media screen and (min-width: 600px) {
        .mdandup_white.mdandup_white {
          color: #fcfcfa;
        }
      }
      @media screen and (min-width: 960px) {
        .lg_black.lg_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("a two-sided breakpoint emits after the one-sided breakpoint it overlaps", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifMdAndUp.white.ifMd.black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "mdandup_white md_black" };
    `,
      `
      @media screen and (min-width: 600px) {
        .mdandup_white.mdandup_white {
          color: #fcfcfa;
        }
      }
      @media screen and (min-width: 600px) and (max-width: 959px) {
        .md_black.md_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("raw min-width queries emit ascending", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.if("@media (min-width: 600px)").white.if("@media (min-width: 900px)").black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "media_min_width_600px_white media_min_width_900px_black" };
    `,
      `
      @media (min-width: 600px) {
        .media_min_width_600px_white.media_min_width_600px_white {
          color: #fcfcfa;
        }
      }
      @media (min-width: 900px) {
        .media_min_width_900px_black.media_min_width_900px_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("raw max-width queries emit descending", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.if("@media (max-width: 1150px)").white.if("@media (max-width: 820px)").black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "media_max_width_1150px_white media_max_width_820px_black" };
    `,
      `
      @media (max-width: 1150px) {
        .media_max_width_1150px_white.media_max_width_1150px_white {
          color: #fcfcfa;
        }
      }
      @media (max-width: 820px) {
        .media_max_width_820px_black.media_max_width_820px_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("min-width queries emit before max-width queries", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.if("@media (max-width: 1000px)").white.if("@media (min-width: 901px)").black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "media_max_width_1000px_white media_min_width_901px_black" };
    `,
      `
      @media (min-width: 901px) {
        .media_min_width_901px_black.media_min_width_901px_black {
          color: #353535;
        }
      }
      @media (max-width: 1000px) {
        .media_max_width_1000px_white.media_max_width_1000px_white {
          color: #fcfcfa;
        }
      }
    `,
    );
  });

  test("queries without a readable width emit last", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifPrint.white.ifLg.black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "print_white lg_black" };
    `,
      `
      @media screen and (min-width: 960px) {
        .lg_black.lg_black {
          color: #353535;
        }
      }
      @media print {
        .print_white.print_white {
          color: #fcfcfa;
        }
      }
    `,
    );
  });

  test("container queries order by width like media queries", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifContainer({ gt: 400 }).white.ifContainer({ gt: 600, lt: 960 }).black.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "container_min_width_401px_white container_min_width_601px_and_max_width_960px_black" };
    `,
      `
      @container (min-width: 401px) {
        .container_min_width_401px_white.container_min_width_401px_white {
          color: #fcfcfa;
        }
      }
      @container (min-width: 601px) and (max-width: 960px) {
        .container_min_width_601px_and_max_width_960px_black.container_min_width_601px_and_max_width_960px_black {
          color: #353535;
        }
      }
    `,
    );
  });

  test("breakpoint after base style: Css.df.ifMd.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.ifMd.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df", color: "md_blue" };
    `,
      `
      .df {
        display: flex;
      }
      @media screen and (min-width: 600px) and (max-width: 959px) {
        .md_blue.md_blue {
          color: #526675;
        }
      }
    `,
    );
  });

  test("breakpoint merges overlapping property: Css.bgBlue.ifSm.bgBlack.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bgBlue.ifSm.bgBlack.$;
    `).toHaveTrussOutput(
      `
      const s = { backgroundColor: "bgBlue sm_bgBlack" };
    `,
      `
      .bgBlue {
        background-color: #526675;
      }
      @media screen and (max-width: 599px) {
        .sm_bgBlack.sm_bgBlack {
          background-color: #353535;
        }
      }
    `,
    );
  });

  test("breakpoint with large: Css.ifLg.df.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifLg.df.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "lg_df" };
    `,
      `
      @media screen and (min-width: 960px) {
        .lg_df.lg_df {
          display: flex;
        }
      }
    `,
    );
  });

  test("breakpoint with combination: Css.ifSmOrMd.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSmOrMd.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "smormd_blue" };
    `,
      `
      @media screen and (max-width: 959px) {
        .smormd_blue.smormd_blue {
          color: #526675;
        }
      }
    `,
    );
  });

  test("breakpoint with variable literal: Css.ifSm.mt(2).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSm.mt(2).$;
    `).toHaveTrussOutput(
      `
      const s = { marginTop: "sm_mt2" };
    `,
      `
      @media screen and (max-width: 599px) {
        .sm_mt2.sm_mt2 {
          margin-top: calc(var(--t-spacing) * 2);
        }
      }
    `,
    );
  });

  test("breakpoint with multi-property: Css.ifSm.ba.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.ifSm.ba.$;
    `).toHaveTrussOutput(
      `
      const s = { borderStyle: "sm_bss", borderWidth: "sm_bw1" };
    `,
      `
      @media screen and (max-width: 599px) {
        .sm_bss.sm_bss {
          border-style: solid;
        }
      }
      @media screen and (max-width: 599px) {
        .sm_bw1.sm_bw1 {
          border-width: 1px;
        }
      }
    `,
    );
  });

  test("breakpoint in JSX: css={Css.ifSm.df.$}", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const el = <div css={Css.ifSm.df.$} />;
    `).toHaveTrussOutput(
      `
      const el = <div className="sm_df" />;
    `,
      `
      @media screen and (max-width: 599px) {
        .sm_df.sm_df {
          display: flex;
        }
      }
    `,
    );
  });

  // ── Pseudo-element tests ─────────────────────────────────────────────

  test("element('::placeholder').blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.element("::placeholder").blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "placeholder_blue" };
    `,
      `
      .placeholder_blue::placeholder {
        color: #526675;
      }
    `,
    );
  });

  test("element('::selection') with static styles", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.element("::selection").bgBlue.white.$;
    `).toHaveTrussOutput(
      `
      const s = { backgroundColor: "selection_bgBlue", color: "selection_white" };
    `,
      `
      .selection_bgBlue::selection {
        background-color: #526675;
      }
      .selection_white::selection {
        color: #fcfcfa;
      }
    `,
    );
  });

  test("element with variable literal: element('::placeholder').bc('red').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.element("::placeholder").bc("red").$;
    `).toHaveTrussOutput(
      `
      const s = { borderColor: "placeholder_bc_red" };
    `,
      `
      .placeholder_bc_red::placeholder {
        border-color: red;
      }
    `,
    );
  });

  test("element + onHover: Css.element('::placeholder').onHover.blue.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.element("::placeholder").onHover.blue.$;
    `).toHaveTrussOutput(
      `
      const s = { color: "placeholder_h_blue" };
    `,
      `
      .placeholder_h_blue:hover::placeholder {
        color: #526675;
      }
    `,
    );
  });

  test("element with non-literal argument errors", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const pe = "::placeholder";
      const s = Css.element(pe).blue.$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: element() requires exactly one string literal argument (e.g. \\\"::placeholder\\\") (test.tsx:3)");
      const pe = "::placeholder";
      const s = { color: "blue" };
    `,
      `
      .blue {
        color: #526675;
      }
    `,
    );
  });

  test("value that nests var() inside var() emits error", () => {
    // Given a box-shadow value where the author wrapped a token in their own var()
    expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const s = Css.add("boxShadow", \`inset 3px 0px 0 0px var(\${Tokens.ThemeAccent})\`).$;
    `).toHaveTrussOutput(
      `
      import { Tokens } from "./Css";
      console.error("[truss] Unsupported pattern: box-shadow value nests var() inside var():\\n  inset 3px 0px 0 0px var(var(--theme-accent))\\nA Tokens member is wrapped in var() automatically. Drop your own var() around it:\\n  \`inset 3px 0px 0 0px \${Tokens.ThemeAccent}\` (test.tsx:2)");
      const s = {};
    `,
      ``,
    );
  });

  test("whitespace does not hide a nested var()", () => {
    // Given the same nesting, but with spaces inside the outer var()
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add("boxShadow", "var( var(--theme-accent) )").$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: box-shadow value nests var() inside var():\\n  var( var(--theme-accent) )\\nA Tokens member is wrapped in var() automatically. Drop your own var() around it:\\n  \`\${Tokens.ThemeAccent}\` (test.tsx:2)");
      const s = {};
    `,
      ``,
    );
  });

  test("nested var() is not box-shadow specific: Css.bs(...)", () => {
    // Given a variable-kind abbreviation, border-style, with the same double-wrapped value
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bs("var(var(--theme-accent))").$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: border-style value nests var() inside var():\\n  var(var(--theme-accent))\\nA Tokens member is wrapped in var() automatically. Drop your own var() around it:\\n  \`\${Tokens.ThemeAccent}\` (test.tsx:2)");
      const s = {};
    `,
      ``,
    );
  });

  test("var() fallback still compiles: var(--a, var(--b))", () => {
    // Given a nested var() that is the fallback argument, which CSS allows
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add("boxShadow", "var(--a, var(--b))").$;
    `).toHaveTrussOutput(
      `
      const s = { boxShadow: "bxs_var_a_var_b" };
    `,
      `
      .bxs_var_a_var_b {
        box-shadow: var(--a, var(--b));
      }
    `,
    );
  });

  test("a bare Tokens member still compiles to a single var()", () => {
    // Given a token passed on its own, which truss wraps in var() itself
    expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const s = Css.bs(Tokens.ThemeAccent).$;
    `).toHaveTrussOutput(
      `
      import { Tokens } from "./Css";
      const s = { borderStyle: ["bs_var", { "--borderStyle": "var(--theme-accent)" }] };
    `,
      `
      .bs_var {
        border-style: var(--borderStyle);
      }
      @property --borderStyle {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("unsupported patterns emit console.error and produce empty object", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.notReal.$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: Unknown abbreviation \\\"notReal\\\" (test.tsx:2)");
      const s = {};
    `,
      ``,
    );
  });

  // ── add() tests ─────────────────────────────────────────────────────

  test("add with string literal value: Css.add('boxShadow', '0 0 0 1px blue').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add("boxShadow", "0 0 0 1px blue").$;
    `).toHaveTrussOutput(
      `
      const s = { boxShadow: "bxs_0_0_0_1px_blue" };
    `,
      `
      .bxs_0_0_0_1px_blue {
        box-shadow: 0 0 0 1px blue;
      }
    `,
    );
  });

  test("add with numeric literal value: Css.add('animationDelay', '300ms').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add("animationDelay", "300ms").$;
    `).toHaveTrussOutput(
      `
      const s = { animationDelay: "animd_300ms" };
    `,
      `
      .animd_300ms {
        animation-delay: 300ms;
      }
    `,
    );
  });

  test("add abbreviates the property name: Css.add('letterSpacing', '-0.022em').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add("letterSpacing", "-0.022em").$;
    `).toHaveTrussOutput(
      `
      const s = { letterSpacing: "ls_neg0_022em" };
    `,
      `
      .ls_neg0_022em {
        letter-spacing: -0.022em;
      }
    `,
    );
  });

  test("add keeps the property name when it has no abbreviation: Css.add('scrollbarGutter', 'stable').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add("scrollbarGutter", "stable").$;
    `).toHaveTrussOutput(
      `
      const s = { scrollbarGutter: "scrollbarGutter_stable" };
    `,
      `
      .scrollbarGutter_stable {
        scrollbar-gutter: stable;
      }
    `,
    );
  });

  test("add shares one class with a multi-property abbreviation for the same declaration", () => {
    // Given `Css.bb`, whose two properties take abbreviated names from the multi-property path
    // And an `add` of `borderBottomStyle: solid`, the same declaration `bb` already emits, but
    // reached through the single-property path, which evaluates the literal and used to spell the
    // property out
    const code = `
      import { Css } from "./Css";
      const s = Css.bb.$;
      const t = Css.add("borderBottomStyle", "solid").$;
    `;

    // Then both paths name it `bbs_solid` and the stylesheet carries the declaration once
    expectTrussTransform(code).toHaveTrussOutput(
      `
      const s = { borderBottomStyle: "bbs_solid", borderBottomWidth: "bbw_1px" };
      const t = { borderBottomStyle: "bbs_solid" };
    `,
      `
      .bbs_solid {
        border-bottom-style: solid;
      }
      .bbw_1px {
        border-bottom-width: 1px;
      }
    `,
    );
  });

  test("add with variable value: Css.add('boxShadow', shadow).$", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const shadow = getShadow();
      const s = Css.add("boxShadow", shadow).$;
    `,
    ).toHaveTrussOutput(
      `
      import { maybeCssVar } from "@homebound/truss/runtime";
      const shadow = getShadow();
      const s = { boxShadow: ["boxShadow_var", { "--boxShadow": maybeCssVar(shadow) }] };
    `,
      `
      .boxShadow_var {
        box-shadow: var(--boxShadow);
      }
      @property --boxShadow {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("add mixed with other chain segments: Css.df.add('wordBreak', 'break-word').black.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.df.add("wordBreak", "break-word").black.$;
    `).toHaveTrussOutput(
      `
      const s = { display: "df", wordBreak: "wbbw", color: "black" };
    `,
      `
      .black {
        color: #353535;
      }
      .df {
        display: flex;
      }
      .wbbw {
        word-break: break-word;
      }
    `,
    );
  });

  test("add uses the property abbreviation in jsx output and generated css", () => {
    const code = `
      import { Css } from "./Css";
      const el = <div css={Css.mt2.add("transition", "all 240ms").$} />;
    `;

    expectTrussTransform(code).toHaveTrussOutput(
      `
      const el = <div className="mt2 tsn_all_240ms" />;
    `,
      `
      .tsn_all_240ms {
        transition: all 240ms;
      }
      .mt2 {
        margin-top: calc(var(--t-spacing) * 2);
      }
    `,
    );
  });

  test("later color spreads override earlier color spreads", () => {
    const code = `
      import { Css, Palette } from "./Css";
      const el = <div css={{
        ...Css.white.$,
        ...Css.color(Palette.Blue).$,
         ...Css.add("color", Palette.Black).$ }
        }
      />;
    `;

    expectTrussTransform(code).toHaveTrussOutput(
      `
      import { Palette } from "./Css";
      import { trussProps, maybeCssVar } from "@homebound/truss/runtime";
      const el = <div {...trussProps({ ...{ color: "white" }, ...{ color: ["color_var", { "--color": maybeCssVar(Palette.Blue) }] }, ...{ color: ["color_var", { "--color": maybeCssVar(Palette.Black) }] } })} />;
    `,
      `
      .white {
        color: #fcfcfa;
      }
      .color_var {
        color: var(--color);
      }
      @property --color {
        syntax: "*";
        inherits: false;
      }
    `,
    );
  });

  test("add with pseudo: Css.onHover.add('textDecoration', 'underline').$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.onHover.add("textDecoration", "underline").$;
    `).toHaveTrussOutput(
      `
      const s = { textDecoration: "h_tdu" };
    `,
      `
      .h_tdu:hover {
        text-decoration: underline;
      }
    `,
    );
  });

  test("with CssProp argument composes inline as spread", () => {
    expectTrussTransform(
      `
      import { Css } from "./Css";
      const base = getBase();
      const sizeStyles = getSize();
      const s = Css.df.with(base).with(sizeStyles).black.$;
    `,
    ).toHaveTrussOutput(
      `
      const base = getBase();
      const sizeStyles = getSize();
      const s = { display: "df", ...base, ...sizeStyles, color: "black" };
    `,
      `
      .black {
        color: #353535;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("with supports destructured fallback expressions", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      function Panel(props) {
        const { height } = props.xss;
        return <div css={Css.h(1).df.bgBlue.with({ height }).black.$} />;
      }
    `).toHaveTrussOutput(
      `
      import { trussProps } from "@homebound/truss/runtime";
      function Panel(props) {
        const { height } = props.xss;
        return <div {...trussProps({ height: "h1", display: "df", backgroundColor: "bgBlue", ...(height === undefined ? {} : { height: height }), color: "black" })} />;
      }
    `,
      `
      .bgBlue {
        background-color: #526675;
      }
      .black {
        color: #353535;
      }
      .df {
        display: flex;
      }
      .h1 {
        height: calc(var(--t-spacing) * 1);
      }
    `,
    );
  });

  test("with object literals skip undefined values", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
       const s = Css.h(1).with({ height }).$;
    `).toHaveTrussOutput(
      `
      const s = { height: "h1", ...(height === undefined ? {} : { height: height }) };
    `,
      `
      .h1 {
        height: calc(var(--t-spacing) * 1);
      }
    `,
    );
  });

  test("with rejects wrong arity", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.with("height", "8px").$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: with() requires exactly 1 argument (test.tsx:2)");
      const s = {};
    `,
      ``,
    );
  });

  test("add with object literal expands into individual properties", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add({ wordBreak: "break-word", display: "grid" }).$;
    `).toHaveTrussOutput(
      `
      const s = { wordBreak: "wbbw", display: "dg" };
    `,
      `
      .dg {
        display: grid;
      }
      .wbbw {
        word-break: break-word;
      }
    `,
    );
  });

  test("add with single non-object arg emits error (use with instead)", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const base = getBase();
      const s = Css.add(base).$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: add() requires 1 or 2 arguments (property name and value, or an object literal), got 1. Supported overloads are add({ prop: value }), add(\\"propName\\", value), and with(cssProp) (test.tsx:3)");
      const base = getBase();
      const s = {};
    `,
      ``,
    );
  });

  test("add with Css expression arg emits error (use with instead): Css.add(Css.black.$).$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.add(Css.black.$).$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: add() requires 1 or 2 arguments (property name and value, or an object literal), got 1. Supported overloads are add({ prop: value }), add(\\"propName\\", value), and with(cssProp) (test.tsx:2)");
      const s = {};
    `,
      `
      .black {
        color: #353535;
      }
    `,
    );
  });

  test("error preserves valid segments: Css.black.add(foo, 'value').df.$", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const foo = getProp();
      const s = Css.black.add(foo, "value").df.$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: add() first argument must be a string literal property name (test.tsx:3)");
      const foo = getProp();
      const s = { color: "black", display: "df" };
    `,
      `
      .black {
        color: #353535;
      }
      .df {
        display: flex;
      }
    `,
    );
  });

  test("add with non-string-literal property name emits console.error", () => {
    expectTrussTransform(`
      import { Css } from "./Css";
      const prop = "boxShadow";
      const s = Css.add(prop, "value").$;
    `).toHaveTrussOutput(
      `
      console.error("[truss] Unsupported pattern: add() first argument must be a string literal property name (test.tsx:3)");
      const prop = "boxShadow";
      const s = {};
    `,
      ``,
    );
  });
});

test("indirect style references via useMemo and function calls", () => {
  expectTrussTransform(`
      import { useMemo } from "react";
      import { Css } from "./Css";

      function SpreadLikeButton(props) {
        const styles = useMemo(() => {
          return getSpreadLikeStyles();
        }, []);

        const attrs = {
          "data-testid": "button",
          css: {
            ...styles.baseStyles,
            ...(props.active && styles.activeStyles),
          },
        };

        return <button {...attrs}>Click me</button>;
      }

      function getSpreadLikeStyles() {
        const borderBottomStyles = Css.bb.$;

        return {
          baseStyles: Css.df.aic.$,
          activeStyles: { ...Css.blue.$, ...borderBottomStyles },
        };
      }
    `).toHaveTrussOutput(
    `
      import { useMemo } from "react";
      function SpreadLikeButton(props) {
        const styles = useMemo(() => {
          return getSpreadLikeStyles();
        }, []);
        const attrs = {
          "data-testid": "button",
          css: { ...styles.baseStyles, ...(props.active && styles.activeStyles) }
        };
        return <button {...attrs}>Click me</button>;
      }
      function getSpreadLikeStyles() {
        const borderBottomStyles = { borderBottomStyle: "bbs_solid", borderBottomWidth: "bbw_1px" };
        return {
          baseStyles: { display: "df", alignItems: "aic" },
          activeStyles: { ...{ color: "blue" }, ...borderBottomStyles }
        };
      }
    `,
    `
      .aic {
        align-items: center;
      }
      .blue {
        color: #526675;
      }
      .df {
        display: flex;
      }
      .bbs_solid {
        border-bottom-style: solid;
      }
      .bbw_1px {
        border-bottom-width: 1px;
      }
    `,
  );
});

test("ternary mixing {} and style object normalizes {} to {}", () => {
  expectTrussTransform(`
      import { Css } from "./Css";

      function TabsContent(props) {
        const styles = props.hideTabs ? {} : Css.pt3.$;
        return <div css={{ ...styles, ...props.contentXss }} />;
      }
    `).toHaveTrussOutput(
    `
      import { trussProps } from "@homebound/truss/runtime";
      function TabsContent(props) {
        const styles = props.hideTabs ? {} : { paddingTop: "pt3" };
        return <div {...trussProps({ ...styles, ...props.contentXss })} />;
      }
    `,
    `
      .pt3 {
        padding-top: calc(var(--t-spacing) * 3);
      }
    `,
  );
});

test("css prop with variable is rewritten even without Css chain usage", () => {
  expectTrussTransform(`
      const styles = getStyles();
      const el = <div css={styles} />;
    `).toHaveTrussOutput(
    `
      import { trussProps } from "@homebound/truss/runtime";
      const styles = getStyles();
      const el = <div {...trussProps(styles)} />;
    `,
    ``,
  );
});

test("css prop with spread object is rewritten even without Css chain usage", () => {
  expectTrussTransform(`
      const styles = getStyles();
      const el = <div css={{ ...styles }} />;
    `).toHaveTrussOutput(
    `
      import { trussProps } from "@homebound/truss/runtime";
      const styles = getStyles();
      const el = <div {...trussProps({ ...styles })} />;
    `,
    ``,
  );
});

test("setVar: ad hoc --keys emit atomic classes", () => {
  expectTrussTransform(`
      import { Css } from "./Css";
      const el = <div css={Css.setVar({ "--local-sidebar": "280px" }).$} />;
    `).toHaveTrussOutput(
    `
      const el = <div className="__local_sidebar_280px" />;
    `,
    `
      .__local_sidebar_280px {
        --local-sidebar: 280px;
      }
    `,
  );
});

test("setVar: config.tokens keys via [Tokens.X]", () => {
  expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const el = <div css={Css.setVar({ [Tokens.ThemeAccent]: "rgba(0,0,0,1)" }).$} />;
    `).toHaveTrussOutput(
    `
      import { Tokens } from "./Css";
      const el = <div className="__theme_accent_rgba_0_0_0_1" />;
    `,
    `
      .__theme_accent_rgba_0_0_0_1 {
        --theme-accent: rgba(0,0,0,1);
      }
    `,
  );
});

test("setVar: responsive media emits breakpoint-wrapped rules", () => {
  expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const el = <div css={Css.setVar({ [Tokens.ThemeAccent]: { default: "blue", media: { sm: "green" } } }).$} />;
    `).toHaveTrussOutput(
    `
      import { Tokens } from "./Css";
      const el = <div className="__theme_accent_blue sm___theme_accent_green" />;
    `,
    `
      .__theme_accent_blue {
        --theme-accent: blue;
      }
      @media screen and (max-width: 599px) {
        .sm___theme_accent_green.sm___theme_accent_green {
          --theme-accent: green;
        }
      }
    `,
  );
});

test("setVar: responsive container rows emit @container rules", () => {
  expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const el = <div css={Css.setVar({ [Tokens.ThemeAccent]: { container: [{ gt: 400, value: "10px" }] } }).$} />;
    `).toHaveTrussOutput(
    `
      import { Tokens } from "./Css";
      const el = <div className="container_min_width_401px___theme_accent_10px" />;
    `,
    `
      @container (min-width: 401px) {
        .container_min_width_401px___theme_accent_10px.container_min_width_401px___theme_accent_10px {
          --theme-accent: 10px;
        }
      }
    `,
  );
});

test("setVar: unknown token member errors and skips defs", () => {
  expectTrussTransform(`
      import { Css, Tokens } from "./Css";
      const el = <div css={Css.setVar({ [Tokens.Missing]: "1" }).$} />;
    `).toHaveTrussOutput(
    `
      import { Tokens } from "./Css";
      console.error("[truss] Unsupported pattern: Unknown token \\"Missing\\" - add it to config.tokens or use a \\"--\\" string literal key (test.tsx:2)");
      const el = <div className="" />;
    `,
    ``,
  );
});

test("pointer events: Css.pen.$", () => {
  expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.pen.$;
    `).toHaveTrussOutput(
    `
      const s = { pointerEvents: "pen" };
    `,
    `
      .pen {
        pointer-events: none;
      }
    `,
  );
});

test("background clip sets the prefixed property too: Css.bgClipText.$", () => {
  expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.bgClipText.$;
    `).toHaveTrussOutput(
    `
      const s = { backgroundClip: "bgcl_text", WebkitBackgroundClip: "WebkitBackgroundClip_text" };
    `,
    `
      .WebkitBackgroundClip_text {
        -webkit-background-clip: text;
      }
      .bgcl_text {
        background-clip: text;
      }
    `,
  );
});

test("scroll margin and inset use increments: Css.smt2.inset0.$", () => {
  expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.smt2.inset0.$;
    `).toHaveTrussOutput(
    `
      const s = { scrollMarginTop: "smt2", inset: "ins_0" };
    `,
    `
      .ins_0 {
        inset: calc(var(--t-spacing) * 0);
      }
      .smt2 {
        scroll-margin-top: calc(var(--t-spacing) * 2);
      }
    `,
  );
});

test("value methods share their property's class prefix: Css.tw(value).$", () => {
  expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.tw(wrap).add("scrollMarginTop", "3px").$;
    `).toHaveTrussOutput(
    `
      import { maybeCssVar } from "@homebound/truss/runtime";
      const s = { textWrap: ["tw_var", { "--textWrap": maybeCssVar(wrap) }], scrollMarginTop: "smt_3px" };
    `,
    `
      .tw_var {
        text-wrap: var(--textWrap);
      }
      .smt_3px {
        scroll-margin-top: 3px;
      }
      @property --textWrap {
        syntax: "*";
        inherits: false;
      }
    `,
  );
});

test("a static takes the shorter of its own name and its declaration's: Css.appearanceNone.listNone.$", () => {
  expectTrussTransform(`
      import { Css } from "./Css";
      const s = Css.appearanceNone.listNone.$;
    `).toHaveTrussOutput(
    `
      const s = { appearance: "app_none", listStyle: "listNone" };
    `,
    `
      .listNone {
        list-style: none;
      }
      .app_none {
        appearance: none;
      }
    `,
  );
});

test("every spelling of one declaration shares a class: Css.pen, Css.pe('none'), Css.add('pointerEvents', 'none')", () => {
  expectTrussTransform(`
      import { Css } from "./Css";
      const a = Css.pen.$;
      const b = Css.pe("none").$;
      const c = Css.add("pointerEvents", "none").$;
    `).toHaveTrussOutput(
    `
      const a = { pointerEvents: "pen" };
      const b = { pointerEvents: "pen" };
      const c = { pointerEvents: "pen" };
    `,
    `
      .pen {
        pointer-events: none;
      }
    `,
  );
});

describe("transform", () => {
  test("module-level block var bindings still reserve runtime helper names without scope crawling", () => {
    // Given a var declaration hoisted from a module-level block
    const source = `
    if (ready) { var trussProps = 1; }
    const element = <div css={styles} />;
  `;

    // When a JSX-only module needs the runtime helper
    const transform = expectTrussTransform(source);

    // Then the injected import cannot collide with the hoisted binding
    transform.toHaveTrussOutput(
      `
    import { trussProps as trussProps_1 } from "@homebound/truss/runtime";
    if (ready) { var trussProps = 1; }
    const element = <div {...trussProps_1(styles)} />;
    `,
      "",
    );
  });

  test("props calls preserve sibling spread order", () => {
    // Given two props spreads sharing an explicit className property
    const source = `import { Css } from "./Css";
    const props = { className: "custom", ...Css.props(first), ...Css.props(second) };`;

    // When the props calls are rewritten
    const transform = expectTrussTransform(source);

    // Then the first spread still consumes the sibling className, matching traversal order
    transform.toHaveTrussOutput(
      `import { trussProps, mergeProps } from "@homebound/truss/runtime";
    const props = { ...mergeProps("custom", undefined, first), ...trussProps(second) };`,
      "",
    );
  });

  test("nested props calls are fully compiled", () => {
    // Given nested props calls whose argument containers will be replaced
    const source = 'import { Css } from "./Css"; const props = Css.props(Css.props(styles));';

    // When the parent and nested calls are rewritten
    const transform = expectTrussTransform(source);

    // Then both levels are compiled rather than leaving a detached child unchanged
    transform.toHaveTrussOutput(
      `import { trussProps } from "@homebound/truss/runtime";
    const props = trussProps(trussProps(styles));`,
      "",
    );
  });

  test("rewrites props calls cloned into a chain's runtime metadata", () => {
    // Given a runtime className argument containing a props call
    const source = 'import { Css } from "./Css"; const s = Css.className(Css.props(styles).className).$;';

    // When the chain is compiled and its runtime argument is cloned
    const transform = expectTrussTransform(source);

    // Then the cloned call is compiled too, before the Css import is removed
    transform.toHaveTrussOutput(
      `import { trussProps } from "@homebound/truss/runtime";
    const s = { className_Css_props_styles_className: trussProps(styles).className };`,
      "",
    );
  });

  test("test bootstrap keeps original expression source locations", () => {
    // Given a side-effect stylesheet import before a Truss expression on line three
    const source = `import "./theme.css.ts";
import { Css } from "./Css";
export const s = Css.df.$;`;

    // When test-mode bootstrap, injection, and expression compilation share the original AST
    const transform = expectTrussTransform(source, { debug: true, injectCss: true });

    // Then the new imports do not shift the debug location and both test CSS steps are emitted
    transform.toHaveTrussOutput(
      `import "./theme.css.ts";
    import { TrussDebugInfo, __injectTrussCSS } from "@homebound/truss/runtime";
    __injectTrussCSS({ rules: [{ priority: 3000, className: "df", cssText: ".df { display: flex; }" }] });
    export const s = { display: ["df", new TrussDebugInfo("test.tsx:3")] };
    import "virtual:truss:test-css";`,
      ".df { display: flex; }",
    );
  });

  test("nested JSX attributes still compile after the enclosing attribute is replaced", () => {
    // Given a Truss attribute whose runtime expression contains another styled element
    const source = 'const el = <div css={getStyles(<span css={inner} />)} className="custom" />;';

    // When attributes are collected and rewritten in normal parent-first traversal order
    const transform = expectTrussTransform(source);

    // Then replacing the outer attribute keeps the nested attribute reachable for compilation
    transform.toHaveTrussOutput(
      `import { trussProps, mergeProps } from "@homebound/truss/runtime";
    const el = <div {...mergeProps("custom", undefined, getStyles(<span {...trussProps(inner)} />))} />;`,
      "",
    );
  });

  test("cloned JSX attributes are compiled by the follow-up traversal", () => {
    // Given a runtime className argument that contains a styled element
    const source = 'import { Css } from "./Css"; const s = Css.className(getClassName(<span css={inner} />)).$;';

    // When compiling the chain clones that argument into the generated style object
    const transform = expectTrussTransform(source);

    // Then the follow-up traversal rewrites the copy rather than the original collected node
    transform.toHaveTrussOutput(
      `import { trussProps } from "@homebound/truss/runtime";
    const s = { className_getClassName_span_css_inner: getClassName(<span {...trussProps(inner)} />) };`,
      "",
    );
  });

  test("replaces a .css.ts css export with undefined and drops the Css import", () => {
    // Given a .css.ts file with a Css chain, a Css.raw value, a plain string, and another runtime export
    const source = `
      import { Css } from "./Css";
      export const zebraRows = "zebraRows";
      export const css = { [\`.\${zebraRows} td\`]: Css.df.aic.$, h1: Css.raw\`margin: 0;\`, body: "margin: 0;" };
      `;
    // When we transform it
    const transform = expectTrussTransform(source, {}, "test.css.ts");
    // Then every rule is in the CSS, the export is undefined, and nothing imports Css
    transform.toHaveTrussOutput(
      `
      export const zebraRows = "zebraRows";
      export const css = undefined;
      `,
      `
      .zebraRows td { display: flex; align-items: center; }
      h1 { margin: 0; }
      body { margin: 0; }
      `,
    );
  });

  test("drops a .css.ts import that only a css export value used", () => {
    // Given a .css.ts chain whose argument reads Tokens
    const source = `
      import { Css, Tokens } from "./Css";
      export const css = { ".focus": Css.bc(Tokens.ThemeAccent).$ };
      `;
    // When we transform it
    const transform = expectTrussTransform(source, {}, "test.css.ts");
    // Then Tokens goes away with Css
    transform.toHaveTrussOutput(`export const css = undefined;`, ".focus { border-color: var(--theme-accent); }");
  });

  test("keeps a .css.ts import that other code still uses", () => {
    // Given a .css.ts file that also exports Css for other modules
    const source = `
      import { Css } from "./Css";
      export const css = { body: Css.df.$ };
      export { Css };
      `;
    // When we transform it
    const transform = expectTrussTransform(source, {}, "test.css.ts");
    // Then the import stays for the re-export
    transform.toHaveTrussOutput(
      `
      import { Css } from "./Css";
      export const css = undefined;
      export { Css };
      `,
      "body { display: flex; }",
    );
  });

  test("replaces a raw-string-only .css.ts css export with undefined", () => {
    // Given a .css.ts file with no Css import, whose selector comes from a local const
    const source = `
      const selector = ".dialog > h2";
      export const css = { [selector]: "margin: 0;" };
      `;
    // When we transform it
    const transform = expectTrussTransform(source, {}, "test.css.ts");
    // Then the export is undefined, and the local const stays for the bundler to drop if unused
    transform.toHaveTrussOutput(
      `
      const selector = ".dialog > h2";
      export const css = undefined;
      `,
      ".dialog > h2 { margin: 0; }",
    );
  });
});

/** Expect helper around transform code and css outputs. */
function expectTrussTransform(code: string, options?: TransformTrussOptions, filename = "test.tsx") {
  const result = transformTruss(snippet(code), filename, mapping, options);
  return expect({
    code: result?.code ? normalize(result.code) : null,
    // A .css.ts file's selector CSS is its output; other files emit atomic CSS
    css: normalize(result?.arbitraryCss ?? atomicCss(result?.rules ?? new Map())),
  });
}

/** The atomic CSS of one file's rules, with the keyframes they name, as the session writes it to truss.css. */
function atomicCss(rules: Map<string, AtomicRule>): string {
  const cssData = generateCssData(rules);
  applyReferencedKeyframes(cssData, mapping);
  return serializeTrussCss(cssData);
}

/** Dedent code snippets so line numbers stay stable. */
function snippet(code: string): string {
  const lines = code.trim().split("\n");
  const indentation = lines.reduce((min, line) => {
    if (line.trim() === "") {
      return min;
    }
    const indent = line.match(/^\s*/)?.[0].length ?? 0;
    return Math.min(min, indent);
  }, Number.POSITIVE_INFINITY);
  if (!Number.isFinite(indentation) || indentation === 0) return lines.join("\n");
  return lines.map((line) => line.slice(indentation)).join("\n");
}

function lineOf(source: string, search: string): number {
  return source.split("\n").findIndex((line) => line.includes(search)) + 1;
}
