const pages = ['pages/index/index', 'pages/add-record/index', 'pages/edit-record/index', 'pages/settings/index']

//  To fully leverage TypeScript's type safety and ensure its correctness, always enclose the configuration object within the global defineAppConfig helper function.
export default defineAppConfig({
  pages,
  window: {
    backgroundTextStyle: 'light',
    navigationBarBackgroundColor: '#0080ff',
    navigationBarTitleText: '燃气费用统计',
    navigationBarTextStyle: 'white'
  }
})
