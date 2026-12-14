import { createRouter, createWebHashHistory } from "vue-router";

export default createRouter({
  history: createWebHashHistory(),
  routes: [
    {
      path: "/board",
      name: "EvalBoard",
      component: () => import("../views/board.vue"),
      meta: { title: "脑电评估看板" },
    },
  ],
});
