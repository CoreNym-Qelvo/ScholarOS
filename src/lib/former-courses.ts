// Historical Ontario transcript codes only. These are not current offerings.
// Contains information licensed under the Open Government Licence – Ontario.
// Grade 9 languages, 2018 course directories (English p. 72, French pp. 63, 110):
// https://www.edu.gov.on.ca/eng/document/curricul/secondary/descript/descri9e.pdf
// https://www.edu.gov.on.ca/fre/document/curricul/secondary/descript/descri9f.pdf
// Senior courses, Ontario Double Cohort Study, provincial enrolment tables in Chapter III:
// https://www.edu.gov.on.ca/fre/document/reports/renfrew/report4.pdf
// https://schoolweb.tdsb.on.ca/Portals/yorkmillsci/docs/Social%20Sciences/canworld1112curr.pdf
// https://data.ontario.ca/en/dataset/course-enrolment-in-secondary-schools
// https://data.ontario.ca/en/dataset/locally-developed-course-enrolment-in-secondary-schools
export const formerCourses: Record<string, [codes: string, name: string, keywords: string][]> = {
  English: [
    ["EAE1P", "English", "法语学校英语 英文 应用型"],
    ["ELS3O", "Literacy Skills: Reading and Writing", "英语读写技能 阅读 写作"],
  ],
  French: [
    ["FSF1P", "Core French", "核心法语 法文 应用型"],
    ["FIF1P", "French Immersion", "沉浸式法语 法语浸入式 法文 应用型"],
    ["FRA1D FRA1P", "Français", "法语 法文 母语 French Francais"],
  ],
  Mathematics: [
    ["MCB4U", "Advanced Functions and Introductory Calculus", "高等函数 高级函数 微积分入门 数学"],
    ["MGA4U", "Geometry and Discrete Mathematics", "几何 离散数学"],
  ],
  Science: [
    ["SNC3E", "Science", "综合科学 理科"],
  ],
  "Computer Science": [
    ["ICS3M ICS4M", "Computer and Information Science", "计算机与信息科学 编程"],
  ],
  Technology: [
    ["ICE3E ICE3M ICE4E ICE4M", "Computer Engineering", "计算机工程 电脑工程 硬件"],
    ["TDJ3E TDJ4E", "Technological Design", "技术设计 工程设计"],
    ["TFH3E TFH4E", "Hospitality and Tourism", "酒店与旅游 餐饮 烹饪"],
    ["TGJ3E TGJ4E", "Communications Technology", "传播技术 通信技术 传媒技术"],
    ["TPA3C", "Health Care", "医疗保健 医护 健康护理 医学"],
    ["TPE3E TPE4E", "Hairstyling and Aesthetics", "美容美发 发型设计"],
    ["TPO4C", "Child Development and Gerontology", "儿童发展与老年学"],
    ["TPT4C", "Medical Technologies", "医疗技术 医学技术"],
    ["TTJ3E", "Transportation Technology", "交通运输技术 汽车"],
  ],
  Geography: [
    ["CGT3E", "Geographics: The Geographer's Toolkit", "地理技术 地理工具 制图 地理信息系统 GIS"],
    ["CGU4C", "World Geography: Urban Patterns and Interactions", "世界地理 城市形态与互动"],
    ["CGU4U", "World Geography: Human Patterns and Interactions", "世界地理 人文地理"],
  ],
  History: [
    ["CHH3C CHH3E", "Canadian History and Politics since 1945", "加拿大历史 战后史 政治"],
  ],
  "Career Studies": [
    ["GPP4O", "Leadership and Peer Support", "领导力 同伴互助"],
  ],
  "Social Science": [
    ["CIC3E", "Making Economic Choices", "经济选择 经济学 理财"],
    ["HFA4M", "Food and Nutrition Sciences", "食物与营养科学 食品 营养学"],
    ["HHS4M", "Individuals and Families in a Diverse Society", "多元社会中的个人与家庭 家庭研究"],
    ["HIP3E", "Managing Personal Resources", "个人资源管理 理财"],
    ["HIR3C", "Managing Personal and Family Resources", "个人与家庭资源管理 家庭研究"],
    ["HNB4O", "The Fashion Industry", "时尚产业 服装"],
    ["HNC3O", "Fashion and Creative Expression", "时尚与创意表达 服装"],
    ["HPD4E", "Parenting and Human Development", "育儿与人类发展"],
    ["HSB4M", "Challenge and Change in Society", "社会挑战与变迁 社会科学"],
    ["HSP3M", "Introduction to Anthropology, Psychology, and Sociology", "人类学 心理学 社会学 社会科学"],
    ["HZB3O", "Philosophy: The Big Questions", "哲学导论 哲学问题"],
  ],
  "Physical Education": [
    ["PLF4C", "Recreation and Fitness Leadership", "休闲 健身领导力 体育"],
    ["PPZ3O", "Health for Life", "终身健康 体育"],
    ["PSE4U", "Exercise Science", "运动科学 体育 运动学"],
  ],
  Arts: [
    ["ASM4O", "Media Arts", "媒体艺术 数字艺术"],
  ],
};
