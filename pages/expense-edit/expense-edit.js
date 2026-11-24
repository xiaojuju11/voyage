import mock from "./mock.js"
const api = require("../../utils/api.js")

Page({
  data:{
    catList:mock.catList,
    payerList:mock.payerList,
    participants:mock.participants,
    catIndex:0,
    payerIndex:0,
    form:{
      money:"",
      name:"",
      date:"2026-11-20",
      remark:""
    }
  },
  onMoneyInput(e){this.setData({"form.money":e.detail.value})},
  onNameInput(e){this.setData({"form.name":e.detail.value})},
  onRemarkInput(e){this.setData({"form.remark":e.detail.value})},
  onCatChange(e){this.setData({catIndex:Number(e.detail.value)})},
  onPayerChange(e){this.setData({payerIndex:Number(e.detail.value)})},
  onDateChange(e){this.setData({"form.date":e.detail.value})},
  toggleSelect(e){
    const id=Number(e.currentTarget.dataset.id)
    const arr=this.data.participants.map(item=>item.id===id ? {...item,selected:!item.selected}:item)
    this.setData({participants:arr})
  },
  async saveBill(){
    const submitData={
      ...this.data.form,
      cat:this.data.catList[this.data.catIndex],
      payer:this.data.payerList[this.data.payerIndex],
      participants:this.data.participants.filter(p=>p.selected).map(p=>p.name)
    }
    try{
      //todo 后端就绪替换为真实post接口
      // await api.post("/api/bill/add",submitData);
      wx.showToast({title:"保存成功",icon:"success",duration:1200})
      setTimeout(()=>wx.navigateBack({delta:1}),1200)
    }catch(err){
      wx.showToast({title:"提交失败，请重试",icon:"none"})
    }
  }
})
