---
name: creative-studio
description: Master skill for 3D graphic design (Blender bpy, Three.js, PBR materials), photorealistic image generation, and ultra-realistic AI/code-driven video pipelines.
---

# Creative Studio Skill (3D, Image & Ultra-Realistic Video)

When the user requests 3D scenes, high-end images, motion graphics, or photorealistic videos, follow these exact technical standards and workflows.

## 1. 3D Graphic Design (Blender Python & Three.js)
- **Always use Physically Based Rendering (PBR):** Configure realistic roughness, metallic, normal, and bump maps. Avoid flat, plastic-looking default materials.
- **Lighting Setup:** Never rely on a single default light. Use a 3-point lighting setup (Key, Fill, Rim) or an HDRI environment map. Set appropriate color temperatures (e.g., 5600K daylight, 3200K warm key).
- **Camera & Composition:** Use realistic focal lengths (35mm for environments, 50mm–85mm for product/portrait shots). Enable Depth of Field (DoF) with subtle aperture values (f/1.8–f/4.0) for cinematic realism.
- **Blender (`bpy`):**
  - Default render engine to `CYCLES` with `denoising = True` (`OPENIMAGEDENOISE`).
  - Use `AgX` or `Filmic` color management with medium-high contrast.
  - Organize collections cleanly and clear default scene objects before generating new geometry.
- **Three.js / React Three Fiber:**
  - Enable `ACESFilmicToneMapping`, soft PCF shadows (`PCFSoftShadowMap`), and realistic environment reflections (`PMREMGenerator` / `<Environment />`).
  - Include subtle camera controls (`OrbitControls` with damping enabled) and optimize geometry/textures for 60fps.

## 2. Image Generation & Prompt Engineering
When generating or refining images (via CLI tools like `inference.sh`, FLUX, Midjourney, Seedream, or Pexo), structure prompts in this exact order:
`[Subject & Action] + [Environment & Props] + [Lighting & Atmosphere] + [Camera, Lens & Film Stock] + [Color Grading & Texture Details] + [Aspect Ratio]`

- **Realism Rules:**
  - Avoid buzzwords like "photorealistic", "hyperrealistic", "8k", or "masterpiece".
  - Describe physical camera traits instead: e.g., *"shot on 35mm Kodak Portra 400, 85mm f/1.4 lens, natural skin pores, subtle film grain, soft window backlight, slight chromatic aberration."*
- **Pipeline:**
  1. Generate 2–4 rapid draft variations to lock composition.
  2. Pick the strongest frame, apply inpainting/edits if needed.
  3. Upscale to 4K only on the final approved frame.

## 3. Ultra-Realistic Video Generation
- **Image-to-Video First:** For maximum realism and consistency, always generate and approve a hero still frame first, then animate it using an image-to-video model (e.g., Veo 3.1, Kling 3.0, Seedance 2.0).
- **Motion Prompting:** Describe *only* the motion and camera movement—do not re-describe static details already present in the starting frame.
  - *Camera:* Slow dolly-in, subtle handheld drift, smooth parallax pan, locked-off tripod shot.
  - *Physics:* Natural cloth movement, drifting dust motes, subtle breathing/micro-expressions, realistic water ripples.
- **Code-Driven Motion Graphics (MP4):**
  - When asked for launch videos, UI animations, or kinetic typography, write frame-accurate code using Remotion, HTML5 Canvas, or Three.js.
  - Enforce smooth spring physics or cubic-bezier easing (`cubic-bezier(0.16, 1, 0.3, 1)`). Never use linear easing for UI or graphic motion.

## Output Rules
- Before rendering or calling an expensive API, briefly state the **scene setup / prompt / camera choice** you are using.
- Save all generated assets, scripts, and renders inside a dedicated `./output/` folder with descriptive filenames.
