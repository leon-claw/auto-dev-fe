<script setup lang="ts">
import { withBase } from "vitepress";
</script>

<template>
  <figure class="product-video">
    <video
      controls
      playsinline
      preload="none"
      width="1920"
      height="1080"
      aria-label="auto-dev-fe 产品介绍，中文字幕与背景音乐"
      :poster="withBase('/media/auto-dev-fe-intro.png')"
    >
      <source :src="withBase('/media/auto-dev-fe-intro.mp4')" type="video/mp4" />
      浏览器无法播放视频，请通过下方链接下载。
    </video>
    <figcaption>
      2 分 05 秒 · 1080P · 中文字幕与轻快背景音乐，无旁白。
      <a :href="withBase('/media/auto-dev-fe-intro.mp4')">观看或下载视频</a>
    </figcaption>
  </figure>
</template>

<style scoped>
.product-video {
  margin: 1.5rem 0 2rem;
}
video {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 16 / 9;
  border: 1px solid var(--vp-c-divider);
  border-radius: 12px;
  background: #0d0f11;
}
figcaption {
  margin-top: 0.75rem;
  color: var(--vp-c-text-2);
  font-size: 0.875rem;
  line-height: 1.7;
}
</style>
