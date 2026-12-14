import { createRouter, createWebHashHistory } from "vue-router";
import StaticView from "@/views/static/index.vue";

const Layout = () => import("@/layout/index.vue");

export const constantRoutes = [
  {
    path: "/right",
    component: Layout,
    redirect: "/right/list",
    meta: { title: "权限管理" },
    children: [
      {
        path: "list",
        name: "RightList",
        component: () => import("@/views/right/index.vue"),
        meta: { title: "权限管理", roles: ["admin"] },
      },
    ],
  },
  {
    path: "/collect",
    component: Layout,
    meta: { title: "menu.collect" },
    children: [
      {
        path: "panel",
        name: "CollectPanel",
        component: () => import("@/views/collect/index.vue"),
        meta: { title: "数据采集面板" },
      },
    ],
  },
  {
    path: "/static",
    name: "StaticPage",
    component: StaticView,
    meta: { title: "静态说明页" },
  },
];

export default createRouter({
  history: createWebHashHistory(),
  routes: constantRoutes,
});
