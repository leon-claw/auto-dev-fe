<template>
  <div>
    <span>{{ $t('tabs.single') }}</span>
    <span>{{ $t('tabs.multi') }}</span>
    <el-input placeholder="请输入采集设备编号" />
  </div>
</template>
<script setup lang="ts">
const modeTip = "默认进入单模态采集";
void modeTip;
</script>
