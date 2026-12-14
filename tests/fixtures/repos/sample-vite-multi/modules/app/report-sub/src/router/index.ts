import { createRouter, createWebHashHistory } from "vue-router";

export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: "/list",
      name: "report-list",
      component: () => import("../pages/list/index.vue"),
    },
  ],
});
